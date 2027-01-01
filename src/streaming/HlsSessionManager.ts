import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Readable } from 'node:stream';
import type { HlsSessionInfo } from '../shared/types.js';
import { buildHlsArgs } from './MediaPipeline.js';

interface ManagedHlsSession {
  sessionId: string;
  infoHash: string;
  fileIndex: number;
  mode: 'remux' | 'transcode';
  startTimeSec: number;
  audioStreamIndex: number;
  canSeekArbitrary: boolean;
  dir: string;
  playlistPath: string;
  process: ChildProcessWithoutNullStreams;
  inputStream: Readable | null;
  ended: boolean;
  lastAccessedAt: number;
  stderrTail: string;
  exitCode: number | null;
}

const SESSION_ID_REGEX = /^[a-f0-9]{24}$/;
const SEGMENT_FILE_REGEX = /^seg_\d{4,6}\.ts$/;
const IDLE_TIMEOUT_MS = 30 * 60 * 1000;
const FIRST_SEGMENT_WAIT_MS = 30000;

export class HlsSessionManager {
  private readonly baseDir: string;
  private readonly sessions = new Map<string, ManagedHlsSession>();
  private cleanupTimer: NodeJS.Timeout | null = null;

  constructor(cacheRootDir: string) {
    this.baseDir = path.resolve(cacheRootDir, '.hls-cache');
    this.wipeDirContents(this.baseDir);
    fs.mkdirSync(this.baseDir, { recursive: true });

    this.cleanupTimer = setInterval(() => {
      const now = Date.now();
      for (const [id, session] of this.sessions.entries()) {
        if (now - session.lastAccessedAt > IDLE_TIMEOUT_MS) {
          this.destroySession(id);
        }
      }
    }, 30000);
    this.cleanupTimer.unref?.();
  }

  private wipeDirContents(dir: string): void {
    try {
      if (fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    } catch {
      // Ignore locked temp files during startup/shutdown cleanup
    }
  }

  private isValidSessionId(id: string): boolean {
    return SESSION_ID_REGEX.test(id);
  }

  async startOrReuseSession(params: {
    infoHash: string;
    fileIndex: number;
    mode: 'remux' | 'transcode';
    copyVideo: boolean;
    startTimeSec: number;
    audioStreamIndex: number;
    source: { kind: 'stream'; stream: Readable } | { kind: 'file'; filePath: string };
    urlPrefix?: string;
  }): Promise<HlsSessionInfo> {
    const infoHash = params.infoHash.toLowerCase();
    const startTimeSec =
      params.source.kind === 'file' && Number.isFinite(params.startTimeSec) && params.startTimeSec > 0
        ? Math.floor(params.startTimeSec)
        : 0;
    const audioStreamIndex =
      Number.isInteger(params.audioStreamIndex) && params.audioStreamIndex >= 0 && params.audioStreamIndex < 64
        ? params.audioStreamIndex
        : 0;
    const canSeekArbitrary = params.source.kind === 'file';
    const urlPrefix = params.urlPrefix ?? '';

    // Reuse an already-running session matching the exact playback parameters
    for (const existing of this.sessions.values()) {
      if (
        existing.infoHash === infoHash &&
        existing.fileIndex === params.fileIndex &&
        existing.mode === params.mode &&
        existing.startTimeSec === startTimeSec &&
        existing.audioStreamIndex === audioStreamIndex &&
        existing.canSeekArbitrary === canSeekArbitrary &&
        existing.exitCode === null
      ) {
        existing.lastAccessedAt = Date.now();
        if (params.source.kind === 'stream') {
          params.source.stream.destroy();
        }
        return {
          sessionId: existing.sessionId,
          playlistUrl: `${urlPrefix}/api/hls/${existing.sessionId}/playlist.m3u8`,
          mode: existing.mode,
          startTimeSec: existing.startTimeSec,
          audioStreamIndex: existing.audioStreamIndex,
          canSeekArbitrary: existing.canSeekArbitrary,
        };
      }
    }

    // Stop any previous session for the same torrent file so FFmpeg processes never pile up
    for (const [id, existing] of this.sessions.entries()) {
      if (existing.infoHash === infoHash && existing.fileIndex === params.fileIndex) {
        this.destroySession(id);
      }
    }

    const sessionId = crypto.randomBytes(12).toString('hex');
    const dir = path.resolve(this.baseDir, sessionId);
    if (!dir.startsWith(this.baseDir + path.sep)) {
      throw new Error('Invalid HLS session directory.');
    }
    fs.mkdirSync(dir, { recursive: true });

    const playlistPath = path.join(dir, 'playlist.m3u8');
    const segmentPattern = path.join(dir, 'seg_%04d.ts');

    const args = buildHlsArgs(params.source, {
      copyVideo: params.copyVideo,
      startTimeSec,
      audioStreamIndex,
      playlistPath,
      segmentPattern,
    });

    const proc = spawn('ffmpeg', args, { shell: false });
    const session: ManagedHlsSession = {
      sessionId,
      infoHash,
      fileIndex: params.fileIndex,
      mode: params.mode,
      startTimeSec,
      audioStreamIndex,
      canSeekArbitrary,
      dir,
      playlistPath,
      process: proc,
      inputStream: params.source.kind === 'stream' ? params.source.stream : null,
      ended: false,
      lastAccessedAt: Date.now(),
      stderrTail: '',
      exitCode: null,
    };

    // Always drain stderr so FFmpeg never blocks on a full 64KB pipe buffer
    proc.stderr.on('data', (chunk: Buffer) => {
      session.stderrTail = (session.stderrTail + chunk.toString('utf8')).slice(-2048);
    });

    proc.on('close', (code) => {
      session.exitCode = code ?? -1;
      session.ended = true;
      if (session.inputStream) {
        session.inputStream.destroy();
        session.inputStream = null;
      }
    });

    proc.on('error', (err) => {
      session.stderrTail = (session.stderrTail + '\n' + err.message).slice(-2048);
      session.exitCode = -1;
      session.ended = true;
    });

    if (params.source.kind === 'stream') {
      const inputStream = params.source.stream;
      inputStream.on('error', () => {
        if (!proc.killed) proc.kill('SIGKILL');
      });
      proc.stdin.on('error', () => {
        inputStream.destroy();
      });
      inputStream.pipe(proc.stdin);
    }

    this.sessions.set(sessionId, session);

    // Wait for the first playable HLS segment before returning so hls.js never hits 404
    const ready = await this.waitForFirstSegment(session, FIRST_SEGMENT_WAIT_MS);
    if (!this.sessions.has(sessionId)) {
      throw new Error('HLS session was superseded by a newer request.');
    }
    if (!ready) {
      if (session.exitCode !== null && session.exitCode !== 0) {
        const detail = session.stderrTail.trim();
        this.destroySession(sessionId);
        throw new Error(detail ? `FFmpeg failed to start stream: ${detail}` : 'Unable to start compatibility stream.');
      }
      if (!fs.existsSync(session.playlistPath)) {
        this.destroySession(sessionId);
        throw new Error('Stream took too long to prepare the first video segment. Peers may be slow — click Retry Playback.');
      }
    }

    return {
      sessionId,
      playlistUrl: `${urlPrefix}/api/hls/${sessionId}/playlist.m3u8`,
      mode: session.mode,
      startTimeSec: session.startTimeSec,
      audioStreamIndex: session.audioStreamIndex,
      canSeekArbitrary: session.canSeekArbitrary,
    };
  }

  private waitForFirstSegment(session: ManagedHlsSession, timeoutMs: number): Promise<boolean> {
    return new Promise((resolve) => {
      const start = Date.now();
      const check = () => {
        if (!this.sessions.has(session.sessionId)) return resolve(false);
        try {
          if (fs.existsSync(session.playlistPath)) {
            const content = fs.readFileSync(session.playlistPath, 'utf8');
            const firstSegPath = path.join(session.dir, 'seg_0000.ts');
            if (
              content.includes('#EXTINF:') &&
              fs.existsSync(firstSegPath) &&
              fs.statSync(firstSegPath).size > 0
            ) {
              return resolve(true);
            }
          }
        } catch {
          // Keep polling until ready or timeout
        }
        if (session.ended) return resolve(false);
        if (Date.now() - start >= timeoutMs) return resolve(false);
        setTimeout(check, 150);
      };
      check();
    });
  }

  getPlaylist(sessionId: string): { content: string; ended: boolean } | null {
    if (!this.isValidSessionId(sessionId)) return null;
    const session = this.sessions.get(sessionId);
    if (!session) return null;
    session.lastAccessedAt = Date.now();
    try {
      if (!fs.existsSync(session.playlistPath)) return null;
      let content = fs.readFileSync(session.playlistPath, 'utf8');
      if (session.ended && !content.includes('#EXT-X-ENDLIST')) {
        content = content.trimEnd() + '\n#EXT-X-ENDLIST\n';
      }
      return { content, ended: session.ended || content.includes('#EXT-X-ENDLIST') };
    } catch {
      return null;
    }
  }

  getSegmentPath(sessionId: string, filename: string): string | null {
    if (!this.isValidSessionId(sessionId) || !SEGMENT_FILE_REGEX.test(filename)) return null;
    const session = this.sessions.get(sessionId);
    if (!session) return null;
    session.lastAccessedAt = Date.now();
    const resolved = path.resolve(session.dir, filename);
    if (!resolved.startsWith(session.dir + path.sep)) return null;
    return fs.existsSync(resolved) ? resolved : null;
  }

  destroySession(sessionId: string): void {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    this.sessions.delete(sessionId);
    if (session.inputStream) {
      session.inputStream.destroy();
      session.inputStream = null;
    }
    try {
      if (!session.process.killed) {
        session.process.kill('SIGKILL');
      }
    } catch {
      // Ignore already exited processes
    }
    // Remove segment folder asynchronously after process teardown
    setTimeout(() => this.wipeDirContents(session.dir), 150).unref?.();
  }

  destroyForTorrent(infoHash: string): void {
    const lower = infoHash.toLowerCase();
    for (const [id, session] of this.sessions.entries()) {
      if (session.infoHash === lower) {
        this.destroySession(id);
      }
    }
  }

  clearAllSessions(): void {
    for (const id of Array.from(this.sessions.keys())) {
      this.destroySession(id);
    }
    this.wipeDirContents(this.baseDir);
    fs.mkdirSync(this.baseDir, { recursive: true });
  }

  destroyAll(): void {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
    for (const id of Array.from(this.sessions.keys())) {
      this.destroySession(id);
    }
    this.wipeDirContents(this.baseDir);
  }
}
