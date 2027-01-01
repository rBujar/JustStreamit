import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import type { Readable } from 'node:stream';
import type { LiveEmbeddedSubtitleResult } from '../shared/types.js';
import {
  MAX_SUBTITLE_FILE_BYTES,
  normalizeToWebVtt,
  parseSubtitleCues,
} from '../shared/subtitles.js';
import type { MediaPipeline } from './MediaPipeline.js';

interface LiveSession {
  key: string;
  infoHash: string;
  fileIndex: number;
  subtitleIndex: number;
  proc: ChildProcessWithoutNullStreams;
  inputStream: Readable;
  chunks: Buffer[];
  totalBytes: number;
  status: 'extracting' | 'complete' | 'error';
  error: string | undefined;
  lastPolledAt: number;
  firstCueResolvers: Array<() => void>;
}

const MAX_ACTIVE_SESSIONS = 2;
const MAX_CACHE_ENTRIES = 20;
const IDLE_TTL_MS = 2 * 60 * 1000;
const INITIAL_WAIT_MS = 1800;

/**
 * Truncates in-progress WebVTT output at the last blank-line cue boundary so
 * partially flushed cues never flicker in the player while FFmpeg is streaming.
 */
function sliceCompleteVttPrefix(raw: string): string {
  const normalized = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lastBreak = normalized.lastIndexOf('\n\n');
  if (lastBreak === -1) return '';
  return normalized.slice(0, lastBreak + 2);
}

function buildResult(rawVtt: string, status: 'extracting' | 'complete' | 'error', error?: string): LiveEmbeddedSubtitleResult {
  const safeRaw = status === 'extracting' ? sliceCompleteVttPrefix(rawVtt) : rawVtt;
  const cues = safeRaw ? parseSubtitleCues(safeRaw, 'vtt') : [];
  const vtt = cues.length > 0 ? normalizeToWebVtt(safeRaw, 'vtt') : 'WEBVTT\n';
  return {
    vtt,
    status,
    cueCount: cues.length,
    ...(error ? { error } : {}),
  };
}

/**
 * Manages progressive live FFmpeg embedded-subtitle extraction sessions and a bounded
 * completed WebVTT cache shared by both Express HTTP and Electron IPC transports.
 */
export class LiveSubtitleManager {
  private sessions = new Map<string, LiveSession>();
  private cache = new Map<string, { vtt: string; cueCount: number }>();
  private cleanupTimer: NodeJS.Timeout;

  constructor(private readonly mediaPipeline: MediaPipeline) {
    this.cleanupTimer = setInterval(() => this.pruneIdleSessions(), 30 * 1000);
    this.cleanupTimer.unref?.();
  }

  static makeKey(infoHash: string, fileIndex: number, subtitleIndex: number): string {
    return `${infoHash.toLowerCase()}:${fileIndex}:${subtitleIndex}`;
  }

  getCached(infoHash: string, fileIndex: number, subtitleIndex: number): LiveEmbeddedSubtitleResult | null {
    const key = LiveSubtitleManager.makeKey(infoHash, fileIndex, subtitleIndex);
    const entry = this.cache.get(key);
    if (!entry) return null;
    // Refresh LRU position
    this.cache.delete(key);
    this.cache.set(key, entry);
    return { vtt: entry.vtt, status: 'complete', cueCount: entry.cueCount };
  }

  private setCached(key: string, vtt: string): number {
    const cueCount = parseSubtitleCues(vtt, 'vtt').length;
    if (this.cache.has(key)) this.cache.delete(key);
    this.cache.set(key, { vtt, cueCount });
    if (this.cache.size > MAX_CACHE_ENTRIES) {
      const oldest = this.cache.keys().next().value;
      if (oldest) this.cache.delete(oldest);
    }
    return cueCount;
  }

  async extractFromCompletedFile(
    infoHash: string,
    fileIndex: number,
    subtitleIndex: number,
    filePath: string
  ): Promise<LiveEmbeddedSubtitleResult> {
    const key = LiveSubtitleManager.makeKey(infoHash, fileIndex, subtitleIndex);
    const cached = this.getCached(infoHash, fileIndex, subtitleIndex);
    if (cached) {
      this.killSession(key);
      return cached;
    }

    this.killSession(key);
    const vtt = await this.mediaPipeline.extractEmbeddedSubtitleToVtt(filePath, subtitleIndex);
    const cueCount = this.setCached(key, vtt);
    return { vtt, status: 'complete', cueCount };
  }

  async pollOrStartLive(
    infoHash: string,
    fileIndex: number,
    subtitleIndex: number,
    createInputStream: () => Readable
  ): Promise<LiveEmbeddedSubtitleResult> {
    const key = LiveSubtitleManager.makeKey(infoHash, fileIndex, subtitleIndex);
    const cached = this.getCached(infoHash, fileIndex, subtitleIndex);
    if (cached) return cached;

    let session = this.sessions.get(key);
    const isFresh = !session;

    if (session) {
      session.lastPolledAt = Date.now();
      if (session.status === 'complete') {
        const raw = Buffer.concat(session.chunks).toString('utf8');
        const result = buildResult(raw, 'complete');
        this.sessions.delete(key);
        return result;
      }
      if (session.status === 'error') {
        const raw = Buffer.concat(session.chunks).toString('utf8');
        const result = buildResult(raw, 'error', session.error);
        this.sessions.delete(key);
        return result;
      }
      const raw = Buffer.concat(session.chunks).toString('utf8');
      return buildResult(raw, 'extracting');
    }

    // Evict oldest active session if already at capacity
    while (this.sessions.size >= MAX_ACTIVE_SESSIONS) {
      const oldestKey = this.sessions.keys().next().value;
      if (!oldestKey) break;
      this.killSession(oldestKey);
    }

    const inputStream = createInputStream();
    const { process: proc, output, getLastError } = this.mediaPipeline.createLiveSubtitleStream(
      inputStream,
      subtitleIndex
    );

    session = {
      key,
      infoHash: infoHash.toLowerCase(),
      fileIndex,
      subtitleIndex,
      proc,
      inputStream,
      chunks: [],
      totalBytes: 0,
      status: 'extracting',
      error: undefined,
      lastPolledAt: Date.now(),
      firstCueResolvers: [],
    };
    this.sessions.set(key, session);

    const resolveWaiters = (target: LiveSession) => {
      if (target.firstCueResolvers.length === 0) return;
      const list = target.firstCueResolvers.splice(0, target.firstCueResolvers.length);
      for (const fn of list) fn();
    };

    let sawCueBlock = false;
    output.on('data', (chunk: Buffer) => {
      if (!session || session.status !== 'extracting') return;
      session.totalBytes += chunk.length;
      if (session.totalBytes > MAX_SUBTITLE_FILE_BYTES) {
        session.status = 'error';
        session.error = 'Extracted subtitle track exceeds the 2 MB limit.';
        this.terminateProcess(session);
        resolveWaiters(session);
        return;
      }
      session.chunks.push(chunk);
      if (!sawCueBlock) {
        const preview = Buffer.concat(session.chunks).toString('utf8').replace(/\r\n/g, '\n');
        if (preview.includes('-->') && preview.includes('\n\n')) {
          sawCueBlock = true;
          resolveWaiters(session);
        }
      }
    });

    proc.on('error', (err) => {
      if (!session || session.status !== 'extracting') return;
      session.status = 'error';
      session.error = err.message || 'Unable to start live subtitle extraction.';
      this.terminateProcess(session);
      resolveWaiters(session);
    });

    proc.on('close', (code) => {
      if (!session) return;
      if (session.status !== 'extracting') {
        resolveWaiters(session);
        return;
      }
      const raw = Buffer.concat(session.chunks).toString('utf8');
      const normalized = normalizeToWebVtt(raw, 'vtt');
      const cueCount = parseSubtitleCues(normalized, 'vtt').length;
      if (code === 0 && cueCount > 0) {
        session.status = 'complete';
        this.setCached(key, normalized);
      } else if (cueCount > 0) {
        session.status = 'error';
        session.error =
          'Live subtitle stream ended early; extracted lines remain visible until the video finishes downloading.';
      } else {
        session.status = 'error';
        const tail = getLastError();
        if (/moov atom not found/i.test(tail)) {
          session.error =
            'This MP4 stores its index at the end of the file, so embedded subtitles will unlock once the download finishes.';
        } else {
          session.error = tail || 'Live embedded subtitle extraction is unavailable while this file downloads.';
        }
      }
      resolveWaiters(session);
    });

    // Wait briefly on the initial call so fast headers either yield opening cues
    // or immediately surface unsupported non-faststart MP4 errors.
    if (isFresh && session.status === 'extracting') {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, INITIAL_WAIT_MS);
        session!.firstCueResolvers.push(() => {
          clearTimeout(timer);
          resolve();
        });
      });
    }

    const latest = this.sessions.get(key);
    if (!latest) {
      const cachedAfter = this.getCached(infoHash, fileIndex, subtitleIndex);
      return cachedAfter ?? { vtt: 'WEBVTT\n', status: 'error', cueCount: 0, error: 'Subtitle stream closed.' };
    }
    const raw = Buffer.concat(latest.chunks).toString('utf8');
    const result = buildResult(raw, latest.status, latest.error);
    if (latest.status !== 'extracting') {
      this.sessions.delete(key);
    }
    return result;
  }

  stopForFile(infoHash: string, fileIndex: number, subtitleIndex?: number): void {
    const hashLower = infoHash.toLowerCase();
    for (const [key, session] of this.sessions.entries()) {
      if (
        session.infoHash === hashLower &&
        session.fileIndex === fileIndex &&
        (subtitleIndex === undefined || session.subtitleIndex === subtitleIndex)
      ) {
        this.killSession(key);
      }
    }
  }

  destroyForTorrent(infoHash: string): void {
    const hashLower = infoHash.toLowerCase();
    for (const [key, session] of this.sessions.entries()) {
      if (session.infoHash === hashLower) {
        this.killSession(key);
      }
    }
    for (const key of this.cache.keys()) {
      if (key.startsWith(`${hashLower}:`)) {
        this.cache.delete(key);
      }
    }
  }

  clearAll(): void {
    for (const key of Array.from(this.sessions.keys())) {
      this.killSession(key);
    }
    this.cache.clear();
  }

  destroyAll(): void {
    clearInterval(this.cleanupTimer);
    this.clearAll();
  }

  private pruneIdleSessions(): void {
    const now = Date.now();
    for (const [key, session] of this.sessions.entries()) {
      if (now - session.lastPolledAt > IDLE_TTL_MS || session.status !== 'extracting') {
        this.killSession(key);
      }
    }
  }

  private terminateProcess(session: LiveSession): void {
    try {
      session.inputStream.destroy();
    } catch {
      // Ignore teardown errors
    }
    try {
      if (!session.proc.killed) session.proc.kill('SIGKILL');
    } catch {
      // Ignore teardown errors
    }
  }

  private killSession(key: string): void {
    const session = this.sessions.get(key);
    if (!session) return;
    this.sessions.delete(key);
    this.terminateProcess(session);
  }
}
