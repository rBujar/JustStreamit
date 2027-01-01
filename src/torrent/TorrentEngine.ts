import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import type { Readable } from 'node:stream';
import WebTorrent, { type WebTorrentFile, type WebTorrentInstance } from 'webtorrent';
import parseTorrent, { toMagnetURI } from 'parse-torrent';
import type {
  PieceAvailabilityBucket,
  StorageStats,
  TorrentFileInfo,
  TorrentStatus,
  TorrentSummary,
} from '../shared/types.js';
import {
  getFileExtension,
  getPlaybackCompatibility,
  getVideoMimeType,
  isSubtitleFilename,
  isVideoFilename,
  sanitizeDisplayName,
  validateMagnetURI,
} from '../shared/validators.js';
import {
  decodeSubtitleBytes,
  MAX_SUBTITLE_FILE_BYTES,
  normalizeToWebVtt,
} from '../shared/subtitles.js';
import type { SettingsStore } from '../settings/SettingsStore.js';
import type { MediaPipeline } from '../streaming/MediaPipeline.js';

/**
 * Checks that `candidate` is strictly contained within `baseDir`, preventing path traversal
 * and handling case-insensitive drive/folder casing on Windows.
 */
export function isPathInsideDir(
  baseDir: string,
  candidate: string,
  platform: NodeJS.Platform = process.platform
): boolean {
  const p = platform === 'win32' ? path.win32 : path.posix;
  const resolvedBase = p.resolve(baseDir);
  const resolvedCandidate = p.resolve(candidate);
  const rel = p.relative(
    platform === 'win32' ? resolvedBase.toLowerCase() : resolvedBase,
    platform === 'win32' ? resolvedCandidate.toLowerCase() : resolvedCandidate
  );
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${p.sep}`) && !p.isAbsolute(rel);
}

interface ManagedTorrent {
  infoHash: string;
  torrent: WebTorrentInstance;
  addedAt: number;
  isTemporaryCache: boolean;
  savePath: string;
  selectedFileIndex: number | null;
  lastPriorityStartPiece: number;
  lastPriorityEndPiece: number;
  errorMessage: string | null;
  metadataTimer: NodeJS.Timeout | null;
  metadataTimedOut: boolean;
  userPaused: boolean;
  displayNameHint?: string;
  discoveredPeers: Set<string>;
}

const PIECE_BUCKET_COUNT = 120;
const METADATA_TIMEOUT_MS = 90000;
const MAX_TRACKED_DISCOVERED_PEERS = 2000;
const DEFAULT_TRACKERS = [
  'http://tracker.opentrackr.org:1337/announce',
  'udp://tracker.opentrackr.org:1337/announce',
  'udp://open.stealth.si:80/announce',
  'udp://tracker.torrent.eu.org:451/announce',
  'udp://explodie.org:6969/announce',
  'udp://exodus.desync.com:6969/announce',
  'udp://open.demonii.com:1337/announce',
  'http://tracker.dler.org:6969/announce',
  'udp://tracker.dler.org:6969/announce',
  'udp://tracker.bittor.pw:1337/announce',
];

export class TorrentEngine extends EventEmitter {
  private readonly client: WebTorrent;
  private readonly managed = new Map<string, ManagedTorrent>();
  private readonly settingsStore: SettingsStore;
  private readonly mediaPipeline: MediaPipeline;
  private readonly runtime: 'electron' | 'web-server';
  private tickTimer: NodeJS.Timeout | null = null;
  private destroyed = false;

  constructor(
    settingsStore: SettingsStore,
    mediaPipeline: MediaPipeline,
    runtime: 'electron' | 'web-server'
  ) {
    super();
    this.settingsStore = settingsStore;
    this.mediaPipeline = mediaPipeline;
    this.runtime = runtime;

    const settings = this.settingsStore.getAll();
    this.client = new WebTorrent({
      maxConns: settings.maxConnections,
      utp: false,
      dht: true,
      tracker: true,
      webSeeds: true,
      lsd: true,
      downloadLimit: settings.maxDownloadSpeedKBps > 0 ? settings.maxDownloadSpeedKBps * 1024 : -1,
      uploadLimit: settings.maxUploadSpeedKBps > 0 ? settings.maxUploadSpeedKBps * 1024 : -1,
    });

    this.client.on('error', (err: Error) => {
      this.emit('engineError', err.message);
    });

    this.tickTimer = setInterval(() => {
      if (!this.destroyed && this.managed.size > 0) {
        this.emit('update');
      }
    }, 1000);
  }

  applySettings(): void {
    const settings = this.settingsStore.getAll();
    (this.client as unknown as { maxConns?: number }).maxConns = settings.maxConnections;
    this.client.throttleDownload(
      settings.maxDownloadSpeedKBps > 0 ? settings.maxDownloadSpeedKBps * 1024 : -1
    );
    this.client.throttleUpload(
      settings.maxUploadSpeedKBps > 0 ? settings.maxUploadSpeedKBps * 1024 : -1
    );
  }

  private getSaveDirectory(isTemporaryCache: boolean): string {
    const settings = this.settingsStore.getAll();
    const base = path.resolve(settings.downloadPath);
    const dir = isTemporaryCache ? path.join(base, 'cache') : path.join(base, 'downloads');
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  private checkDiskSpace(targetDir: string): { freeBytes: number | null; totalBytes: number | null } {
    try {
      const statfs = (fs as unknown as { statfsSync?: (p: string) => { bavail: number; bsize: number; blocks: number } }).statfsSync;
      if (typeof statfs === 'function') {
        const s = statfs(targetDir);
        return {
          freeBytes: Number(s.bavail) * Number(s.bsize),
          totalBytes: Number(s.blocks) * Number(s.bsize),
        };
      }
    } catch {
      // Fallback below
    }
    return { freeBytes: null, totalBytes: null };
  }

  private computeFolderSize(dirPath: string): number {
    if (!fs.existsSync(dirPath)) return 0;
    let total = 0;
    const stack = [dirPath];
    let visited = 0;
    while (stack.length > 0 && visited < 5000) {
      const current = stack.pop()!;
      visited++;
      try {
        const entries = fs.readdirSync(current, { withFileTypes: true });
        for (const entry of entries) {
          const full = path.join(current, entry.name);
          if (entry.isDirectory()) {
            stack.push(full);
          } else if (entry.isFile()) {
            total += fs.statSync(full).size;
          }
        }
      } catch {
        // Ignore unreadable transient files
      }
    }
    return total;
  }

  getStorageStats(): StorageStats {
    const settings = this.settingsStore.getAll();
    const base = path.resolve(settings.downloadPath);
    const cacheDir = path.join(base, 'cache');
    fs.mkdirSync(cacheDir, { recursive: true });
    const { freeBytes, totalBytes } = this.checkDiskSpace(base);
    const caps = this.mediaPipeline.getCapabilitiesSync();

    let activeStreamCount = 0;
    for (const item of this.managed.values()) {
      if (!item.torrent.paused && item.selectedFileIndex !== null) activeStreamCount++;
    }

    return {
      downloadPath: base,
      cacheUsedBytes: this.computeFolderSize(cacheDir),
      cacheLimitBytes: settings.cacheLimitMB * 1024 * 1024,
      diskFreeBytes: freeBytes,
      diskTotalBytes: totalBytes,
      ffmpegAvailable: caps.ffmpegAvailable,
      ffprobeAvailable: caps.ffprobeAvailable,
      ffmpegVersion: caps.ffmpegVersion,
      runtime: this.runtime,
      platform: process.platform,
      activeStreamCount,
    };
  }

  async clearCache(): Promise<{ clearedBytes: number; storage: StorageStats }> {
    const settings = this.settingsStore.getAll();
    const base = path.resolve(settings.downloadPath);
    const cacheDir = path.resolve(base, 'cache');
    if (!cacheDir.startsWith(base + path.sep)) {
      throw new Error('Invalid cache directory configuration.');
    }

    const activeHashes = new Set<string>();
    for (const item of this.managed.values()) {
      if (item.isTemporaryCache) activeHashes.add(item.infoHash.toLowerCase());
    }

    const beforeBytes = this.computeFolderSize(cacheDir);

    if (fs.existsSync(cacheDir)) {
      const entries = fs.readdirSync(cacheDir, { withFileTypes: true });
      for (const entry of entries) {
        const entryPath = path.resolve(cacheDir, entry.name);
        if (!entryPath.startsWith(cacheDir + path.sep)) continue;
        // Skip folders actively used by running temporary streams
        let isActive = false;
        for (const item of this.managed.values()) {
          if (item.isTemporaryCache && path.resolve(item.savePath, item.torrent.name || '') === entryPath) {
            isActive = true;
            break;
          }
        }
        if (isActive && activeHashes.size > 0) continue;
        try {
          fs.rmSync(entryPath, { recursive: true, force: true });
        } catch {
          // Ignore locked files
        }
      }
    }

    const afterBytes = this.computeFolderSize(cacheDir);
    const clearedBytes = Math.max(0, beforeBytes - afterBytes);
    this.emit('update');
    return { clearedBytes, storage: this.getStorageStats() };
  }

  async addMagnet(
    rawMagnetURI: string,
    options: { saveMode?: 'cache' | 'download'; autoSelectVideo?: boolean } = {}
  ): Promise<TorrentSummary> {
    const validation = validateMagnetURI(rawMagnetURI);
    if (!validation.valid || !validation.normalizedMagnet) {
      throw new Error(validation.error ?? 'Invalid magnet link.');
    }

    let parsedHash: string | undefined = validation.infoHash?.toLowerCase();
    try {
      const parsed = parseTorrent(validation.normalizedMagnet);
      if (parsed.infoHash) parsedHash = parsed.infoHash.toLowerCase();
    } catch {
      throw new Error('Could not parse this magnet link. Verify that it is complete and properly formatted.');
    }

    if (parsedHash && this.managed.has(parsedHash)) {
      const existing = this.managed.get(parsedHash)!;
      if (existing.userPaused || existing.torrent.paused) {
        return this.resume(parsedHash);
      }
      this.emit('update');
      return this.serializeTorrent(existing);
    }

    const settings = this.settingsStore.getAll();
    const isTemporaryCache = options.saveMode
      ? options.saveMode === 'cache'
      : !settings.keepFilesAfterStream;
    const savePath = this.getSaveDirectory(isTemporaryCache);

    const disk = this.checkDiskSpace(savePath);
    if (disk.freeBytes !== null && disk.freeBytes < 64 * 1024 * 1024) {
      throw new Error('Insufficient disk space. Free up space or change the cache folder in Settings.');
    }

    const torrent = this.client.add(validation.normalizedMagnet, {
      path: savePath,
      announce: DEFAULT_TRACKERS,
      destroyStoreOnDestroy: isTemporaryCache,
    });

    const key = (parsedHash || torrent.infoHash || `pending-${Date.now()}`).toLowerCase();
    const entry = this.registerTorrent(key, torrent, isTemporaryCache, savePath, validation.displayName);

    if (options.autoSelectVideo !== false && torrent.ready) {
      this.autoSelectLargestVideo(entry);
    }

    this.emit('update');
    return this.serializeTorrent(entry);
  }

  async addTorrentBuffer(
    buffer: Buffer,
    options: { saveMode?: 'cache' | 'download'; autoSelectVideo?: boolean } = {}
  ): Promise<TorrentSummary> {
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
      throw new Error('The selected .torrent file is empty.');
    }

    let parsed;
    try {
      parsed = parseTorrent(buffer);
      if (!parsed || !parsed.infoHash) {
        throw new Error('Missing info hash');
      }
    } catch {
      throw new Error('This file is not a valid BitTorrent (.torrent) file or it may be corrupted.');
    }

    const hash = parsed.infoHash.toLowerCase();
    if (this.managed.has(hash)) {
      const existing = this.managed.get(hash)!;
      if (existing.userPaused || existing.torrent.paused) {
        return this.resume(hash);
      }
      this.emit('update');
      return this.serializeTorrent(existing);
    }

    const settings = this.settingsStore.getAll();
    const isTemporaryCache = options.saveMode
      ? options.saveMode === 'cache'
      : !settings.keepFilesAfterStream;
    const savePath = this.getSaveDirectory(isTemporaryCache);

    const disk = this.checkDiskSpace(savePath);
    if (disk.freeBytes !== null && disk.freeBytes < 64 * 1024 * 1024) {
      throw new Error('Insufficient disk space. Free up space or change the cache folder in Settings.');
    }

    const torrent = this.client.add(buffer, {
      path: savePath,
      announce: DEFAULT_TRACKERS,
      destroyStoreOnDestroy: isTemporaryCache,
    });

    const entry = this.registerTorrent(hash, torrent, isTemporaryCache, savePath, parsed.name);
    if (options.autoSelectVideo !== false && torrent.ready) {
      this.autoSelectLargestVideo(entry);
    }

    this.emit('update');
    return this.serializeTorrent(entry);
  }

  private registerTorrent(
    initialKey: string,
    torrent: WebTorrentInstance,
    isTemporaryCache: boolean,
    savePath: string,
    displayNameHint?: string
  ): ManagedTorrent {
    const entry: ManagedTorrent = {
      infoHash: initialKey,
      torrent,
      addedAt: Date.now(),
      isTemporaryCache,
      savePath,
      selectedFileIndex: null,
      lastPriorityStartPiece: 0,
      lastPriorityEndPiece: 0,
      errorMessage: null,
      metadataTimer: null,
      metadataTimedOut: false,
      userPaused: false,
      displayNameHint,
      discoveredPeers: new Set<string>(),
    };

    this.managed.set(initialKey, entry);
    this.patchTorrentNetworking(torrent);
    this.startMetadataTimer(entry);

    torrent.on('infoHash', () => {
      if (torrent.infoHash) {
        const realHash = torrent.infoHash.toLowerCase();
        if (realHash !== entry.infoHash) {
          this.managed.delete(entry.infoHash);
          entry.infoHash = realHash;
          this.managed.set(realHash, entry);
          this.emit('update');
        }
      }
    });

    torrent.on('metadata', () => {
      if (entry.metadataTimer) {
        clearTimeout(entry.metadataTimer);
        entry.metadataTimer = null;
      }
      entry.metadataTimedOut = false;
      this.emit('metadataReady', this.serializeTorrent(entry));
      this.emit('update');
    });

    torrent.on('ready', () => {
      if (entry.metadataTimer) {
        clearTimeout(entry.metadataTimer);
        entry.metadataTimer = null;
      }
      entry.metadataTimedOut = false;
      // Check disk space against real torrent size if not already cached
      const disk = this.checkDiskSpace(entry.savePath);
      if (disk.freeBytes !== null && torrent.length > 0 && disk.freeBytes < Math.min(torrent.length, 512 * 1024 * 1024)) {
        entry.errorMessage = 'Low disk space detected for streaming cache. Free up space in Settings.';
      }
      if (entry.selectedFileIndex === null) {
        const videoFiles = torrent.files
          .map((f, idx) => ({ f, idx }))
          .filter(({ f }) => isVideoFilename(f.name));
        // Auto-select immediately only when there is exactly one video file;
        // if multiple exist, wait for user selection OR prioritize largest softly.
        if (videoFiles.length === 1) {
          this.applySequentialSelection(entry, videoFiles[0]!.idx);
        }
      } else {
        this.applySequentialSelection(entry, entry.selectedFileIndex);
      }
      this.emit('update');
    });

    torrent.on('wire', (wire: { uninterested?: () => void; choke?: () => void }) => {
      if (entry.metadataTimedOut && torrent.numPeers > 0) {
        entry.metadataTimedOut = false;
      }
      if (entry.userPaused) {
        try {
          wire.uninterested?.();
          wire.choke?.();
        } catch {
          // Ignore closed wire errors
        }
      }
    });

    torrent.on('peer', (peer: string | { id?: string }) => {
      if (entry.discoveredPeers.size < MAX_TRACKED_DISCOVERED_PEERS) {
        const id = typeof peer === 'string' ? peer : peer?.id;
        if (id) entry.discoveredPeers.add(id);
      }
    });

    torrent.on('noPeers', () => {
      this.emit('update');
    });

    torrent.on('done', () => {
      this.emit('update');
    });

    torrent.on('error', (err: Error) => {
      entry.errorMessage = err?.message || 'An unexpected torrent connection error occurred.';
      this.emit('update');
    });

    return entry;
  }

  private startMetadataTimer(entry: ManagedTorrent): void {
    if (entry.metadataTimer) {
      clearTimeout(entry.metadataTimer);
      entry.metadataTimer = null;
    }
    entry.metadataTimer = setTimeout(() => {
      if (!entry.torrent.ready && !entry.torrent.destroyed && !entry.userPaused) {
        entry.metadataTimedOut = true;
        this.emit('update');
      }
    }, METADATA_TIMEOUT_MS);
  }

  /**
   * Patches two webtorrent@1.9.7 bugs that break metadata discovery and peer connectivity:
   * 1. Before metadata arrives, torrent.length is undefined, so Math.max(length - downloaded, 0)
   *    becomes NaN and HTTP trackers receive "&left=" and reject the announce with HTTP 400.
   * 2. torrent._numConns only counts already-connected peers, so _drain() dials every queued
   *    peer at once (100-300+ simultaneous sockets), triggering NAT/firewall timeouts on healthy peers.
   */
  private patchTorrentNetworking(torrent: WebTorrentInstance): void {
    const internal = torrent as unknown as {
      _getAnnounceOpts?: () => Record<string, unknown>;
      _drain?: () => void;
      _queue?: Array<unknown>;
      _peers?: Record<string, { destroyed?: boolean; connected?: boolean; conn?: unknown }>;
      destroyed?: boolean;
      paused?: boolean;
      client?: { maxConns?: number };
    };

    internal._getAnnounceOpts = () => {
      const hasLength =
        typeof torrent.length === 'number' && Number.isFinite(torrent.length) && torrent.length > 0;
      return {
        left: hasLength ? Math.max(Math.floor(torrent.length - (torrent.downloaded || 0)), 0) : 1,
      };
    };

    if (typeof internal._drain === 'function') {
      const origDrain = internal._drain.bind(torrent);
      let draining = false;
      internal._drain = () => {
        if (draining || internal.destroyed || internal.paused) return;
        draining = true;
        try {
          const maxConns = Math.max(10, Number(internal.client?.maxConns) || 55);
          const maxPendingDials = Math.min(20, Math.max(8, Math.floor(maxConns / 2)));
          while (Array.isArray(internal._queue) && internal._queue.length > 0) {
            if (internal.destroyed || internal.paused) break;
            let activeConns = 0;
            let pendingConns = 0;
            const peers = internal._peers;
            if (peers) {
              for (const id in peers) {
                const p = peers[id];
                if (!p || p.destroyed) continue;
                if (p.connected) activeConns++;
                else if (p.conn) pendingConns++;
              }
            }
            if (activeConns >= maxConns || pendingConns >= maxPendingDials) break;
            const before = internal._queue.length;
            origDrain();
            if (internal._queue.length === before) break;
          }
        } finally {
          draining = false;
        }
      };
    }
  }

  private autoSelectLargestVideo(entry: ManagedTorrent): void {
    const videos = entry.torrent.files
      .map((f, idx) => ({ f, idx }))
      .filter(({ f }) => isVideoFilename(f.name))
      .sort((a, b) => b.f.length - a.f.length);
    if (videos.length > 0) {
      this.applySequentialSelection(entry, videos[0]!.idx);
    }
  }

  private getFilePieceRange(torrent: WebTorrentInstance, file: WebTorrentFile): { startPiece: number; endPiece: number; startByteOffset: number } {
    let offset = 0;
    for (const f of torrent.files) {
      if (f === file) break;
      offset += f.length;
    }
    const pieceLength = torrent.pieceLength || 1;
    const startPiece = Math.floor(offset / pieceLength);
    const endPiece = Math.max(
      startPiece,
      Math.floor(Math.max(offset, offset + file.length - 1) / pieceLength)
    );
    return { startPiece, endPiece, startByteOffset: offset };
  }

  private applySequentialSelection(entry: ManagedTorrent, fileIndex: number): void {
    const { torrent } = entry;
    const file = torrent.files[fileIndex];
    if (!file) return;

    entry.selectedFileIndex = fileIndex;

    // Deselect all other files to save bandwidth & cache disk space
    torrent.files.forEach((f, idx) => {
      if (idx === fileIndex) {
        f.select();
      } else {
        f.deselect();
      }
    });

    const { startPiece, endPiece } = this.getFilePieceRange(torrent, file);
    const pieceLength = torrent.pieceLength || 1;
    const settings = this.settingsStore.getAll();
    const headBytes = settings.bufferThresholdMB * 1024 * 1024;
    const headPieces = Math.max(2, Math.ceil(headBytes / pieceLength));
    const criticalEnd = Math.min(endPiece, startPiece + headPieces);

    // Prioritize initial sequential pieces immediately
    try {
      torrent.select(startPiece, endPiece, 1);
      torrent.critical(startPiece, criticalEnd);
      // Also prioritize last 4MB for MP4/MKV moov/cues metadata atom located at EOF
      const tailPieces = Math.max(1, Math.ceil((4 * 1024 * 1024) / pieceLength));
      const tailStart = Math.max(criticalEnd, endPiece - tailPieces);
      torrent.select(tailStart, endPiece, 2);
      entry.lastPriorityStartPiece = startPiece;
      entry.lastPriorityEndPiece = criticalEnd;
    } catch {
      // Torrent may still be initializing piece store
    }
  }

  selectFile(infoHash: string, fileIndex: number): TorrentSummary {
    const entry = this.getManagedOrThrow(infoHash);
    if (!entry.torrent.ready) {
      entry.selectedFileIndex = fileIndex;
      return this.serializeTorrent(entry);
    }
    if (!entry.torrent.files[fileIndex]) {
      throw new Error('The requested video file was not found in this torrent.');
    }
    this.applySequentialSelection(entry, fileIndex);
    this.emit('update');
    return this.serializeTorrent(entry);
  }

  prioritizeByteRange(infoHash: string, fileIndex: number, startByte: number, endByte?: number): void {
    const entry = this.managed.get(infoHash.toLowerCase());
    if (!entry || entry.userPaused || !entry.torrent.ready) return;
    const file = entry.torrent.files[fileIndex];
    if (!file) return;

    const { startPiece, endPiece, startByteOffset } = this.getFilePieceRange(entry.torrent, file);
    const pieceLength = entry.torrent.pieceLength || 1;
    const clampedStart = Math.max(0, Math.min(file.length - 1, startByte));
    const reqStartPiece = Math.max(startPiece, Math.floor((startByteOffset + clampedStart) / pieceLength));
    const windowBytes = Math.max(
      this.settingsStore.getAll().bufferThresholdMB * 1024 * 1024,
      endByte !== undefined ? endByte - clampedStart : 8 * 1024 * 1024
    );
    const reqEndPiece = Math.min(endPiece, reqStartPiece + Math.max(2, Math.ceil(windowBytes / pieceLength)));

    try {
      entry.torrent.critical(reqStartPiece, reqEndPiece);
      entry.torrent.select(reqStartPiece, Math.min(endPiece, reqEndPiece + 6), 2);
      entry.lastPriorityStartPiece = reqStartPiece;
      entry.lastPriorityEndPiece = reqEndPiece;
    } catch {
      // Ignore transient piece-store selection issues during teardown
    }
  }

  getFileReadStream(
    infoHash: string,
    fileIndex: number,
    range?: { start: number; end: number }
  ): { file: WebTorrentFile; stream: Readable; torrent: WebTorrentInstance } {
    const entry = this.getManagedOrThrow(infoHash);
    if (!entry.torrent.ready) {
      throw new Error('Torrent metadata is not ready yet. Please wait for peers to respond.');
    }
    const file = entry.torrent.files[fileIndex];
    if (!file) {
      throw new Error('The selected video file is no longer available in this torrent.');
    }

    const start = range ? range.start : 0;
    const end = range ? range.end : Math.max(0, file.length - 1);
    if (!entry.userPaused) {
      this.prioritizeByteRange(infoHash, fileIndex, start, Math.min(file.length - 1, start + 6 * 1024 * 1024));
    }

    const stream = file.createReadStream(range ? { start, end } : undefined);
    return { file, stream, torrent: entry.torrent };
  }

  /**
   * Opens a sequential read stream without modifying CineFlow's active video piece
   * priority window (used for progressive embedded subtitle extraction).
   */
  createPassiveReadStream(infoHash: string, fileIndex: number): Readable {
    const entry = this.getManagedOrThrow(infoHash);
    if (!entry.torrent.ready) {
      throw new Error('Torrent metadata is not ready yet.');
    }
    const file = entry.torrent.files[fileIndex];
    if (!file) {
      throw new Error('The selected video file is no longer available in this torrent.');
    }
    return file.createReadStream();
  }

  /**
   * Returns the resolved on-disk path ONLY when the selected file has completely finished
   * downloading and resides strictly inside the torrent's configured savePath directory.
   */
  getVerifiedCompleteFilePath(infoHash: string, fileIndex: number): string | null {
    const entry = this.managed.get(infoHash.toLowerCase());
    if (!entry || !entry.torrent.ready) return null;
    const file = entry.torrent.files[fileIndex];
    if (!file) return null;

    const reportedProgressComplete = file.progress >= 0.999;
    const reportedBytesComplete = file.length > 0 && file.downloaded >= file.length;
    if (!reportedProgressComplete && !reportedBytesComplete) return null;

    const baseDirs = Array.from(
      new Set([entry.savePath, entry.torrent.path].filter((dir): dir is string => Boolean(dir)))
    );

    for (const rawBase of baseDirs) {
      const baseDir = path.resolve(rawBase);
      const candidate = path.resolve(baseDir, file.path);
      if (!isPathInsideDir(baseDir, candidate)) continue;

      try {
        if (!fs.existsSync(candidate)) continue;
        const stat = fs.statSync(candidate);
        if (!stat.isFile()) continue;
        if (!reportedProgressComplete && stat.size < file.length) continue;
        return candidate;
      } catch {
        continue;
      }
    }
    return null;
  }

  /**
   * Reads a sidecar subtitle file (.srt/.vtt/.ass/.ssa) from the torrent, prioritizing its pieces
   * when still downloading, enforcing a strict 2 MB limit, and normalizing to clean WebVTT.
   */
  async readSubtitleFileAsVtt(infoHash: string, fileIndex: number): Promise<string> {
    const entry = this.getManagedOrThrow(infoHash);
    if (!entry.torrent.ready) {
      throw new Error('Torrent metadata is not ready yet.');
    }
    const file = entry.torrent.files[fileIndex];
    if (!file || !isSubtitleFilename(file.name)) {
      throw new Error('Subtitle file not found in this torrent.');
    }
    if (file.length > MAX_SUBTITLE_FILE_BYTES) {
      throw new Error('This subtitle file is larger than the 2 MB limit.');
    }

    const ext = getFileExtension(file.name);
    const localPath = this.getVerifiedCompleteFilePath(infoHash, fileIndex);
    if (localPath) {
      const buf = fs.readFileSync(localPath);
      return normalizeToWebVtt(decodeSubtitleBytes(buf), ext);
    }

    // Prioritize this small sidecar file at critical+urgent priority so it never starves behind video pieces
    if (!entry.userPaused) {
      try {
        const { startPiece, endPiece } = this.getFilePieceRange(entry.torrent, file);
        entry.torrent.select(startPiece, endPiece, 2);
        entry.torrent.critical(startPiece, endPiece);
      } catch {
        try {
          file.select();
        } catch {
          // Ignore transient selection errors
        }
      }
    }

    const raw = await new Promise<string>((resolve, reject) => {
      const chunks: Buffer[] = [];
      let total = 0;
      let settled = false;
      const stream = file.createReadStream();

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        stream.destroy();
        reject(new Error('Timed out downloading subtitle file from peers. Try again in a moment.'));
      }, 45000);

      stream.on('data', (chunk: Buffer | string) => {
        if (settled) return;
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        total += buf.length;
        if (total > MAX_SUBTITLE_FILE_BYTES) {
          settled = true;
          clearTimeout(timer);
          stream.destroy();
          reject(new Error('This subtitle file is larger than the 2 MB limit.'));
          return;
        }
        chunks.push(buf);
      });

      stream.on('end', () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(decodeSubtitleBytes(Buffer.concat(chunks)));
      });

      stream.on('error', (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      });
    });

    return normalizeToWebVtt(raw, ext);
  }

  pause(infoHash: string): TorrentSummary {
    const entry = this.getManagedOrThrow(infoHash);
    entry.userPaused = true;
    const torrent = entry.torrent as unknown as {
      pause: () => void;
      ready: boolean;
      files: Array<{ deselect: () => void }>;
      pieces?: Array<unknown>;
      deselect: (start: number, end: number, priority?: number | boolean) => void;
      _selections?: Array<unknown>;
      wires?: Array<{
        uninterested?: () => void;
        choke?: () => void;
        requests?: Array<unknown>;
      }>;
    };

    torrent.pause();

    // webtorrent@1.9.7's torrent.pause() only flips this.paused = true without halting active wires
    // or clearing piece selections. Deselect everything and choke/uninterest peers immediately.
    if (torrent.ready) {
      try {
        torrent.files.forEach((f) => f.deselect());
        if (torrent.pieces && torrent.pieces.length > 0) {
          torrent.deselect(0, torrent.pieces.length - 1, false);
          torrent.deselect(0, torrent.pieces.length - 1, 1);
          torrent.deselect(0, torrent.pieces.length - 1, 2);
        }
        if (Array.isArray(torrent._selections)) {
          torrent._selections.length = 0;
        }
      } catch {
        // Ignore teardown races
      }
    }

    if (Array.isArray(torrent.wires)) {
      for (const wire of torrent.wires) {
        try {
          wire.uninterested?.();
          wire.choke?.();
        } catch {
          // Ignore closed wire errors
        }
      }
    }

    this.emit('update');
    return this.serializeTorrent(entry);
  }

  resume(infoHash: string): TorrentSummary {
    const entry = this.getManagedOrThrow(infoHash);
    entry.userPaused = false;
    entry.torrent.resume();

    // Unchoke peers so transfers restart immediately
    const wires = (entry.torrent as unknown as {
      wires?: Array<{ unchoke?: () => void; interested?: () => void }>;
    }).wires;
    if (Array.isArray(wires)) {
      for (const wire of wires) {
        try {
          wire.unchoke?.();
        } catch {
          // Ignore closed wire errors
        }
      }
    }

    if (entry.selectedFileIndex !== null && entry.torrent.ready) {
      this.applySequentialSelection(entry, entry.selectedFileIndex);
    } else if (!entry.torrent.ready) {
      entry.metadataTimedOut = false;
      this.startMetadataTimer(entry);
    }

    // Kick the paced peer queue immediately so queued peers resume dialing
    try {
      (entry.torrent as unknown as { _drain?: () => void })._drain?.();
    } catch {
      // Ignore teardown races
    }

    this.emit('update');
    return this.serializeTorrent(entry);
  }

  async remove(infoHash: string, deleteData: boolean): Promise<void> {
    const key = infoHash.toLowerCase();
    const entry = this.managed.get(key);
    if (!entry) return;

    if (entry.metadataTimer) {
      clearTimeout(entry.metadataTimer);
      entry.metadataTimer = null;
    }

    const shouldDestroyStore = deleteData || entry.isTemporaryCache;
    const torrentName = entry.torrent.name;
    const savePath = path.resolve(entry.savePath);
    const torrentPath =
      torrentName && typeof entry.torrent.path === 'string' && entry.torrent.path
        ? path.resolve(entry.torrent.path, torrentName)
        : null;

    // Remove from active map and push snapshot right away so the UI updates instantly
    // even if WebTorrent takes a moment to release OS file handles.
    this.managed.delete(key);
    this.emit('update');

    try {
      const internal = entry.torrent as unknown as {
        pause?: () => void;
        wires?: Array<{ uninterested?: () => void; choke?: () => void }>;
      };
      internal.pause?.();
      if (Array.isArray(internal.wires)) {
        for (const wire of internal.wires) {
          try {
            wire.uninterested?.();
            wire.choke?.();
          } catch {
            // Ignore closed wire errors
          }
        }
      }
    } catch {
      // Ignore teardown races
    }

    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      };
      // webtorrent@1.9.7 can hang destroy() when a video/file handle is still closing on desktop OSes
      const timer = setTimeout(done, 3000);
      try {
        entry.torrent.destroy({ destroyStore: shouldDestroyStore }, () => done());
      } catch {
        done();
      }
    });

    if (shouldDestroyStore && torrentPath && torrentPath.startsWith(savePath + path.sep)) {
      setTimeout(() => {
        try {
          if (fs.existsSync(torrentPath)) {
            fs.rmSync(torrentPath, { recursive: true, force: true });
          }
        } catch {
          // Ignore locked files already queued for cleanup
        }
      }, 400).unref?.();
    }

    this.emit('update');
  }

  getSummary(infoHash: string): TorrentSummary | null {
    const entry = this.managed.get(infoHash.toLowerCase());
    return entry ? this.serializeTorrent(entry) : null;
  }

  listSummaries(): TorrentSummary[] {
    return Array.from(this.managed.values())
      .sort((a, b) => b.addedAt - a.addedAt)
      .map((entry) => this.serializeTorrent(entry));
  }

  private getManagedOrThrow(infoHash: string): ManagedTorrent {
    const entry = this.managed.get(infoHash.toLowerCase());
    if (!entry) {
      throw new Error('This torrent is no longer active. Re-add it from your Library or paste the magnet link again.');
    }
    return entry;
  }

  private countSeeders(torrent: WebTorrentInstance): number {
    if (!torrent.wires?.length) return 0;
    const pieceCount = torrent.pieces?.length ?? 0;
    let seeders = 0;
    for (const wire of torrent.wires) {
      if (wire.type === 'webSeed') {
        seeders++;
        continue;
      }
      const bf = wire.peerPieces;
      if (!bf || pieceCount === 0) continue;
      // Check all pieces for small torrents, dense sample including first/last for huge ones
      let full = true;
      const step = pieceCount <= 512 ? 1 : Math.max(1, Math.floor(pieceCount / 32));
      for (let i = 0; i < pieceCount; i += step) {
        if (!bf.get(i)) {
          full = false;
          break;
        }
      }
      if (full && bf.get(pieceCount - 1)) seeders++;
    }
    return seeders;
  }

  private buildPieceMap(entry: ManagedTorrent): PieceAvailabilityBucket[] {
    const { torrent } = entry;
    const totalPieces = torrent.pieces?.length ?? 0;
    if (totalPieces === 0 || !torrent.bitfield) return [];

    const bucketCount = Math.min(PIECE_BUCKET_COUNT, totalPieces);
    const buckets: PieceAvailabilityBucket[] = [];
    const piecesPerBucket = totalPieces / bucketCount;

    for (let b = 0; b < bucketCount; b++) {
      const start = Math.floor(b * piecesPerBucket);
      const end = Math.max(start + 1, Math.floor((b + 1) * piecesPerBucket));
      let have = 0;
      const count = end - start;
      for (let p = start; p < end && p < totalPieces; p++) {
        if (torrent.bitfield.get(p)) have++;
      }
      const priority =
        entry.selectedFileIndex !== null &&
        start <= entry.lastPriorityEndPiece &&
        end >= entry.lastPriorityStartPiece;

      buckets.push({
        ratio: count > 0 ? have / count : 0,
        priority,
      });
    }

    return buckets;
  }

  private computeBufferStats(entry: ManagedTorrent): {
    bufferedBytes: number;
    bufferTargetBytes: number;
    bufferPercent: number;
    readyToPlay: boolean;
  } {
    const settings = this.settingsStore.getAll();
    const configuredTarget = settings.bufferThresholdMB * 1024 * 1024;
    const { torrent } = entry;

    if (!torrent.ready || entry.selectedFileIndex === null) {
      return { bufferedBytes: 0, bufferTargetBytes: configuredTarget, bufferPercent: 0, readyToPlay: false };
    }

    const file = torrent.files[entry.selectedFileIndex];
    if (!file) {
      return { bufferedBytes: 0, bufferTargetBytes: configuredTarget, bufferPercent: 0, readyToPlay: false };
    }

    const target = Math.min(configuredTarget, Math.max(256 * 1024, Math.floor(file.length * 0.15 || configuredTarget)));
    const { startPiece, endPiece } = this.getFilePieceRange(torrent, file);
    const pieceLength = torrent.pieceLength || 1;

    // Count contiguous downloaded bytes starting from the beginning of the selected file
    let contiguousBytes = 0;
    if (torrent.bitfield) {
      for (let p = startPiece; p <= endPiece; p++) {
        if (!torrent.bitfield.get(p)) break;
        contiguousBytes += pieceLength;
        if (contiguousBytes >= target) break;
      }
    }

    const bufferedBytes = Math.min(file.length, Math.max(contiguousBytes, Math.min(file.downloaded, target * 0.5)));
    const ratio = target > 0 ? Math.min(1, bufferedBytes / target) : 0;
    const readyToPlay = (contiguousBytes >= target && file.downloaded > 0) || file.progress >= 0.99;

    return {
      bufferedBytes,
      bufferTargetBytes: target,
      bufferPercent: ratio,
      readyToPlay,
    };
  }

  private serializeTorrent(entry: ManagedTorrent): TorrentSummary {
    const { torrent } = entry;
    const files: TorrentFileInfo[] = torrent.ready
      ? torrent.files.map((f, index) => ({
          index,
          name: sanitizeDisplayName(f.name),
          path: f.path,
          length: f.length,
          downloaded: f.downloaded,
          progress: f.progress,
          isVideo: isVideoFilename(f.name),
          isSubtitle: isSubtitleFilename(f.name),
          extension: getFileExtension(f.name),
          mimeType: getVideoMimeType(f.name),
          compatibility: getPlaybackCompatibility(f.name),
        }))
      : [];

    const videoFiles = files.filter((f) => f.isVideo);
    const numSeeders = this.countSeeders(torrent);
    const buffer = this.computeBufferStats(entry);

    let status: TorrentStatus = 'connecting';
    let statusMessage = 'Connecting to swarm and DHT...';

    const isPaused = entry.userPaused || Boolean(torrent.paused);

    if (entry.errorMessage) {
      status = 'error';
      statusMessage = entry.errorMessage;
    } else if (isPaused) {
      status = 'paused';
      statusMessage = 'Paused';
    } else if (!torrent.ready) {
      const discovered = entry.discoveredPeers.size;
      if (entry.metadataTimedOut && torrent.numPeers === 0) {
        status = 'no_peers';
        statusMessage =
          discovered > 0
            ? `Found ${discovered} peer${discovered === 1 ? '' : 's'}, but none responded with metadata yet. Still retrying...`
            : 'No peers found via DHT or trackers yet. The torrent may have no active seeders.';
      } else if (torrent.numPeers > 0) {
        status = 'fetching_metadata';
        statusMessage = `Retrieving metadata from ${torrent.numPeers} peer${torrent.numPeers === 1 ? '' : 's'}...`;
      } else if (discovered > 0) {
        status = 'connecting';
        statusMessage = `Found ${discovered} peer${discovered === 1 ? '' : 's'} — connecting to retrieve metadata...`;
      } else {
        status = 'connecting';
        statusMessage = 'Searching DHT and trackers for peers...';
      }
    } else if (videoFiles.length === 0) {
      status = 'error';
      statusMessage = 'No supported video files were found in this torrent.';
    } else if (torrent.done || torrent.progress >= 1) {
      status = 'seeding';
      statusMessage = 'Download complete — ready for instant playback';
    } else if (torrent.numPeers === 0) {
      status = 'no_peers';
      statusMessage = 'Waiting for available peers and seeders...';
    } else if (entry.selectedFileIndex === null && videoFiles.length > 1) {
      status = 'ready';
      statusMessage = `Found ${videoFiles.length} video files — choose one to stream`;
    } else if (buffer.readyToPlay) {
      status = 'streaming';
      statusMessage = 'Buffered sequentially and ready to stream';
    } else {
      status = 'buffering';
      statusMessage = `Buffering starting segments (${Math.round(buffer.bufferPercent * 100)}%)...`;
    }

    let safeMagnet = torrent.magnetURI || '';
    if (!safeMagnet && torrent.infoHash) {
      try {
        safeMagnet = toMagnetURI({ infoHash: torrent.infoHash, name: torrent.name });
      } catch {
        safeMagnet = `magnet:?xt=urn:btih:${torrent.infoHash}`;
      }
    }

    return {
      infoHash: entry.infoHash,
      name: sanitizeDisplayName(torrent.name || entry.displayNameHint || `Torrent ${entry.infoHash.slice(0, 8)}`),
      magnetURI: safeMagnet,
      status,
      statusMessage,
      errorMessage: entry.errorMessage,
      totalSize: torrent.length || 0,
      downloaded: torrent.downloaded || 0,
      uploaded: torrent.uploaded || 0,
      progress: torrent.progress || 0,
      downloadSpeed: isPaused ? 0 : torrent.downloadSpeed || 0,
      uploadSpeed: isPaused ? 0 : torrent.uploadSpeed || 0,
      numPeers: torrent.numPeers || 0,
      numSeeders,
      timeRemaining: isPaused
        ? null
        : Number.isFinite(torrent.timeRemaining) && torrent.timeRemaining > 0
          ? torrent.timeRemaining
          : null,
      ratio: Number.isFinite(torrent.ratio) ? torrent.ratio : 0,
      addedAt: entry.addedAt,
      paused: isPaused,
      metadataReady: Boolean(torrent.ready),
      isTemporaryCache: entry.isTemporaryCache,
      savePath: entry.savePath,
      selectedFileIndex: entry.selectedFileIndex,
      bufferedBytes: buffer.bufferedBytes,
      bufferTargetBytes: buffer.bufferTargetBytes,
      bufferPercent: buffer.bufferPercent,
      readyToPlay: buffer.readyToPlay,
      pieceCount: torrent.pieces?.length ?? 0,
      pieceLength: torrent.pieceLength || 0,
      pieceMap: this.buildPieceMap(entry),
      files,
      videoFiles,
    };
  }

  async destroy(): Promise<void> {
    this.destroyed = true;
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    for (const entry of this.managed.values()) {
      if (entry.metadataTimer) clearTimeout(entry.metadataTimer);
    }
    await new Promise<void>((resolve) => {
      try {
        this.client.destroy(() => resolve());
      } catch {
        resolve();
      }
    });
  }
}
