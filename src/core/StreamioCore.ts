import { EventEmitter } from 'node:events';
import path from 'node:path';
import os from 'node:os';
import type {
  AddTorrentRequest,
  AppSettings,
  AppSnapshot,
  LibraryEntry,
  LiveEmbeddedSubtitleResult,
  StorageStats,
  TorrentSummary,
  UpdateProgressRequest,
} from '../shared/types.js';
import { SettingsStore } from '../settings/SettingsStore.js';
import { LibraryStore } from '../library/LibraryStore.js';
import { MediaPipeline } from '../streaming/MediaPipeline.js';
import { HlsSessionManager } from '../streaming/HlsSessionManager.js';
import { LiveSubtitleManager } from '../streaming/LiveSubtitleManager.js';
import { TorrentEngine } from '../torrent/TorrentEngine.js';

export interface StreamioCoreOptions {
  dataDir?: string;
  defaultDownloadPath?: string;
  runtime: 'electron' | 'web-server';
}

export class StreamioCore extends EventEmitter {
  readonly settings: SettingsStore;
  readonly library: LibraryStore;
  readonly mediaPipeline: MediaPipeline;
  readonly hls: HlsSessionManager;
  readonly liveSubtitles: LiveSubtitleManager;
  readonly engine: TorrentEngine;

  private lastEmitTime = 0;

  constructor(options: StreamioCoreOptions) {
    super();
    const baseDataDir = options.dataDir ?? path.join(os.homedir(), '.streamio');
    const defaultDownloadPath =
      options.defaultDownloadPath ?? path.join(os.tmpdir(), 'streamio-storage');

    this.settings = new SettingsStore(baseDataDir, defaultDownloadPath);
    this.library = new LibraryStore(baseDataDir);
    this.mediaPipeline = new MediaPipeline();
    this.hls = new HlsSessionManager(defaultDownloadPath);
    this.liveSubtitles = new LiveSubtitleManager(this.mediaPipeline);
    this.engine = new TorrentEngine(this.settings, this.mediaPipeline, options.runtime);

    // Kick off non-blocking FFmpeg detection
    this.mediaPipeline.detectCapabilities().then(() => {
      this.emitSnapshot(true);
    });

    this.engine.on('metadataReady', (summary: TorrentSummary) => {
      const target =
        (summary.selectedFileIndex !== null ? summary.files[summary.selectedFileIndex] : null) ??
        summary.videoFiles[0];
      if (target) {
        this.library.upsertTorrentEntry({
          infoHash: summary.infoHash,
          name: summary.name,
          fileName: target.name,
          fileIndex: target.index,
          fileSize: target.length,
          magnetURI: summary.magnetURI,
          isTemporaryCache: summary.isTemporaryCache,
        });
      }
      this.emitSnapshot(true);
    });

    this.engine.on('update', () => {
      this.emitSnapshot(false);
    });
  }

  private emitSnapshot(force: boolean): void {
    const now = Date.now();
    if (!force && now - this.lastEmitTime < 450) return;
    this.lastEmitTime = now;
    this.emit('snapshot', this.getSnapshot());
  }

  getSnapshot(): AppSnapshot {
    return {
      torrents: this.engine.listSummaries(),
      library: this.library.getAll(),
      settings: this.settings.getAll(),
      storage: this.engine.getStorageStats(),
      timestamp: Date.now(),
    };
  }

  async addMagnet(req: AddTorrentRequest): Promise<TorrentSummary> {
    const summary = await this.engine.addMagnet(req.magnetURI, {
      saveMode: req.saveMode,
      autoSelectVideo: req.autoSelectVideo,
    });
    this.emitSnapshot(true);
    return summary;
  }

  async addTorrentBuffer(buffer: Buffer, saveMode?: 'cache' | 'download'): Promise<TorrentSummary> {
    const summary = await this.engine.addTorrentBuffer(buffer, { saveMode });
    this.emitSnapshot(true);
    return summary;
  }

  selectFile(infoHash: string, fileIndex: number): TorrentSummary {
    const summary = this.engine.selectFile(infoHash, fileIndex);
    const file = summary.files[fileIndex];
    if (file) {
      this.library.upsertTorrentEntry({
        infoHash: summary.infoHash,
        name: summary.name,
        fileName: file.name,
        fileIndex: file.index,
        fileSize: file.length,
        magnetURI: summary.magnetURI,
        isTemporaryCache: summary.isTemporaryCache,
      });
    }
    this.emitSnapshot(true);
    return summary;
  }

  pauseTorrent(infoHash: string): TorrentSummary {
    const s = this.engine.pause(infoHash);
    this.emitSnapshot(true);
    return s;
  }

  resumeTorrent(infoHash: string): TorrentSummary {
    const s = this.engine.resume(infoHash);
    this.emitSnapshot(true);
    return s;
  }

  async removeTorrent(infoHash: string, deleteData: boolean): Promise<void> {
    this.hls.destroyForTorrent(infoHash);
    this.liveSubtitles.destroyForTorrent(infoHash);
    await this.engine.remove(infoHash, deleteData);
    this.emitSnapshot(true);
  }

  async getEmbeddedSubtitleLive(
    infoHash: string,
    fileIndex: number,
    subtitleIndex: number
  ): Promise<LiveEmbeddedSubtitleResult> {
    if (!Number.isInteger(subtitleIndex) || subtitleIndex < 0 || subtitleIndex >= 64) {
      throw new Error('Invalid embedded subtitle index.');
    }
    const summary = this.engine.getSummary(infoHash);
    const fileInfo = summary?.files[fileIndex];
    if (!summary || !summary.metadataReady || !fileInfo) {
      throw new Error('Video file not found in this torrent.');
    }

    const cached = this.liveSubtitles.getCached(infoHash, fileIndex, subtitleIndex);
    if (cached) return cached;

    const caps = await this.mediaPipeline.detectCapabilities();
    if (!caps.ffmpegAvailable) {
      return {
        vtt: 'WEBVTT\n',
        status: 'error',
        cueCount: 0,
        error: 'FFmpeg is required to extract embedded subtitles. Upload an .srt/.vtt file instead.',
      };
    }

    const localFilePath = this.engine.getVerifiedCompleteFilePath(infoHash, fileIndex);
    if (localFilePath) {
      const probe = await this.mediaPipeline.probeSource(localFilePath, fileInfo.name, true);
      const track = probe.subtitleTracks?.find((t) => t.index === subtitleIndex);
      if (!track) throw new Error('Embedded subtitle track not found.');
      if (track.isImageBased) {
        return {
          vtt: 'WEBVTT\n',
          status: 'error',
          cueCount: 0,
          error: `Image-based subtitles (${track.codec?.toUpperCase() || 'PGS/VobSub'}) are not supported as text overlays.`,
        };
      }
      return this.liveSubtitles.extractFromCompletedFile(infoHash, fileIndex, subtitleIndex, localFilePath);
    }

    return this.liveSubtitles.pollOrStartLive(infoHash, fileIndex, subtitleIndex, () =>
      this.engine.createPassiveReadStream(infoHash, fileIndex)
    );
  }

  stopLiveEmbeddedSubtitle(infoHash: string, fileIndex: number, subtitleIndex?: number): void {
    this.liveSubtitles.stopForFile(infoHash, fileIndex, subtitleIndex);
  }

  notifySeek(infoHash: string, fileIndex: number, byteOffset: number): void {
    this.engine.prioritizeByteRange(infoHash, fileIndex, byteOffset);
  }

  updateLibraryProgress(req: UpdateProgressRequest): LibraryEntry {
    const entry = this.library.updateProgress(req);
    this.emitSnapshot(false);
    return entry;
  }

  removeLibraryEntry(infoHash: string, fileIndex?: number): void {
    this.library.remove(infoHash, fileIndex);
    this.emitSnapshot(true);
  }

  updateSettings(partial: Partial<AppSettings>): AppSettings {
    const next = this.settings.update(partial);
    this.engine.applySettings();
    this.emitSnapshot(true);
    return next;
  }

  async clearCache(): Promise<{ clearedBytes: number; storage: StorageStats }> {
    this.hls.clearAllSessions();
    this.liveSubtitles.clearAll();
    const result = await this.engine.clearCache();
    this.emitSnapshot(true);
    return result;
  }

  async shutdown(): Promise<void> {
    this.hls.destroyAll();
    this.liveSubtitles.destroyAll();
    await this.engine.destroy();
  }
}
