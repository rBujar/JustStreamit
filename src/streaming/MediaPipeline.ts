import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import type { Readable } from 'node:stream';
import type {
  AudioTrackInfo,
  EmbeddedSubtitleTrackInfo,
  MediaProbeInfo,
  StreamMode,
} from '../shared/types.js';
import { getFileExtension, getPlaybackCompatibility } from '../shared/validators.js';
import {
  isImageSubtitleCodec,
  MAX_SUBTITLE_FILE_BYTES,
  normalizeToWebVtt,
} from '../shared/subtitles.js';

export interface HlsBuildOptions {
  copyVideo: boolean;
  startTimeSec: number;
  audioStreamIndex: number;
  playlistPath: string;
  segmentPattern: string;
}

/**
 * Builds FFmpeg arguments for MPEG-TS HLS streaming with exact shared PCR/PTS/DTS clocks.
 * Uses `aresample=async=1:first_pts=0` (proven to preserve real audio delays without pitch warping)
 * and omits `-fflags +genpts` and `-tune zerolatency` so B-frames and movie pacing stay clean.
 */
export function buildHlsArgs(
  source: { kind: 'stream'; stream: Readable } | { kind: 'file'; filePath: string },
  options: HlsBuildOptions
): string[] {
  const safeAudioIdx =
    Number.isInteger(options.audioStreamIndex) && options.audioStreamIndex >= 0 && options.audioStreamIndex < 64
      ? options.audioStreamIndex
      : 0;

  const args: string[] = ['-hide_banner', '-loglevel', 'warning'];

  if (source.kind === 'file') {
    if (options.startTimeSec > 0 && Number.isFinite(options.startTimeSec)) {
      args.push('-ss', options.startTimeSec.toFixed(2));
    }
    args.push('-fflags', '+discardcorrupt', '-i', source.filePath);
  } else {
    args.push(
      '-fflags',
      '+discardcorrupt',
      '-probesize',
      '6000000',
      '-analyzeduration',
      '4000000',
      '-i',
      'pipe:0'
    );
  }

  // Capital V skips embedded cover art (attached_pic); drop subtitles/data tracks
  args.push('-map', '0:V:0?', '-map', `0:a:${safeAudioIdx}?`, '-sn', '-dn');

  if (options.copyVideo) {
    args.push('-c:v', 'copy');
  } else {
    args.push(
      '-c:v',
      'libx264',
      '-preset',
      'superfast',
      '-crf',
      '23',
      '-maxrate',
      '6M',
      '-bufsize',
      '12M',
      '-profile:v',
      'main',
      '-level',
      '4.1',
      '-pix_fmt',
      'yuv420p',
      '-vf',
      "scale='min(1920,iw)':-2",
      '-g',
      '48',
      '-keyint_min',
      '48',
      '-sc_threshold',
      '0',
      '-force_key_frames',
      'expr:gte(t,n_forced*2)'
    );
  }

  args.push(
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    '-ar',
    '48000',
    '-ac',
    '2',
    '-af',
    'aresample=async=1:first_pts=0',
    '-f',
    'hls',
    '-hls_time',
    '2',
    '-hls_list_size',
    '0',
    '-hls_playlist_type',
    'event',
    '-hls_segment_type',
    'mpegts',
    '-hls_flags',
    'temp_file',
    '-hls_segment_filename',
    options.segmentPattern,
    options.playlistPath
  );

  return args;
}

export interface FfmpegCapabilities {
  ffmpegAvailable: boolean;
  ffprobeAvailable: boolean;
  ffmpegVersion: string | null;
}

const BROWSER_DIRECT_VIDEO_CODECS = new Set(['h264', 'avc1', 'vp8', 'vp9', 'av1', 'theora']);
const BROWSER_REMUX_VIDEO_CODECS = new Set(['h264', 'avc1']);
const BROWSER_SAFE_PIXEL_FORMATS = new Set(['yuv420p', 'yuvj420p', 'nv12']);
const BROWSER_SAFE_AUDIO_CODECS = new Set(['aac', 'mp3', 'opus', 'vorbis', 'flac']);

function isTenBitOrUnsupportedProfile(profile: string | null, pixFmt: string | null): boolean {
  const p = (profile ?? '').toLowerCase();
  const f = (pixFmt ?? '').toLowerCase();
  if (p.includes('10') || p.includes('12') || p.includes('4:2:2') || p.includes('4:4:4')) {
    return true;
  }
  if (f && !BROWSER_SAFE_PIXEL_FORMATS.has(f)) {
    return true;
  }
  return false;
}

export class MediaPipeline {
  private capabilities: FfmpegCapabilities = {
    ffmpegAvailable: false,
    ffprobeAvailable: false,
    ffmpegVersion: null,
  };
  private probed = false;

  async detectCapabilities(): Promise<FfmpegCapabilities> {
    if (this.probed) return { ...this.capabilities };

    const checkBinary = (bin: string, args: string[]): Promise<string | null> =>
      new Promise((resolve) => {
        execFile(bin, args, { timeout: 4000, shell: false }, (err, stdout) => {
          if (err) return resolve(null);
          resolve(stdout?.toString().split('\n')[0]?.trim() || 'available');
        });
      });

    const [ffmpegVer, ffprobeVer] = await Promise.all([
      checkBinary('ffmpeg', ['-version']),
      checkBinary('ffprobe', ['-version']),
    ]);

    this.capabilities = {
      ffmpegAvailable: Boolean(ffmpegVer),
      ffprobeAvailable: Boolean(ffprobeVer),
      ffmpegVersion: ffmpegVer
        ? ffmpegVer.replace(/^ffmpeg version\s+/i, '').split(' ')[0] ?? ffmpegVer
        : null,
    };
    this.probed = true;
    return { ...this.capabilities };
  }

  getCapabilitiesSync(): FfmpegCapabilities {
    return { ...this.capabilities };
  }

  /**
   * Probes media metadata from a local loopback HTTP URL or verified local file path.
   * Detects HEVC/H.265, 10-bit H.264, MPEG-4/Xvid, and unsupported audio codecs that
   * otherwise cause audio-only playback with a black video frame in Chromium/Electron.
   */
  async probeSource(target: string, filename: string, isLocalFile = false): Promise<MediaProbeInfo> {
    const caps = await this.detectCapabilities();
    const ext = getFileExtension(filename).replace(/^\./, '') || null;
    const compat = getPlaybackCompatibility(filename);

    const fallback: MediaProbeInfo = {
      container: ext,
      videoCodec: null,
      audioCodec: null,
      pixelFormat: null,
      videoProfile: null,
      duration: null,
      width: null,
      height: null,
      bitrate: null,
      needsTranscode: compat !== 'native',
      canDirectPlay: compat === 'native',
      canRemuxVideo: false,
      recommendedMode: compat === 'native' ? 'direct' : caps.ffmpegAvailable ? 'transcode' : 'direct',
      reason: compat === 'native' ? null : `Container .${ext ?? 'video'} requires compatibility streaming.`,
      ffmpegAvailable: caps.ffmpegAvailable,
    };

    if (!caps.ffprobeAvailable) return fallback;

    // Enforce loopback-only target when probing over HTTP
    if (!isLocalFile) {
      try {
        const parsed = new URL(target);
        if (parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost') {
          return fallback;
        }
      } catch {
        return fallback;
      }
    }

    return new Promise((resolve) => {
      const args = [
        '-v',
        'error',
        '-print_format',
        'json',
        '-show_format',
        '-show_streams',
        '-probesize',
        '6000000',
        '-analyzeduration',
        '4000000',
        target,
      ];

      execFile('ffprobe', args, { timeout: 12000, shell: false, maxBuffer: 2 * 1024 * 1024 }, (err, stdout) => {
        if (err || !stdout) return resolve(fallback);
        try {
          const data = JSON.parse(stdout) as {
            format?: { format_name?: string; duration?: string; bit_rate?: string };
            streams?: Array<{
              codec_type?: string;
              codec_name?: string;
              pix_fmt?: string;
              profile?: string;
              width?: number;
              height?: number;
              channels?: number;
              sample_rate?: string;
              disposition?: { attached_pic?: number; default?: number; forced?: number };
              tags?: { language?: string; title?: string };
            }>;
          };

          // Ignore embedded cover art images (attached_pic) when finding the real video track
          const videoStream = data.streams?.find(
            (s) => s.codec_type === 'video' && !s.disposition?.attached_pic
          );
          const audioStreams = data.streams?.filter((s) => s.codec_type === 'audio') ?? [];
          const defaultAudioIdx = audioStreams.findIndex((s) => Boolean(s.disposition?.default));
          const audioStreamIndex = defaultAudioIdx >= 0 ? defaultAudioIdx : 0;
          const audioStream = audioStreams[audioStreamIndex];
          const audioTracks: AudioTrackInfo[] = audioStreams.map((s, idx) => ({
            index: idx,
            language: s.tags?.language ?? null,
            title: s.tags?.title ?? null,
            codec: s.codec_name?.toLowerCase() ?? null,
            channels: typeof s.channels === 'number' ? s.channels : null,
            isDefault: idx === audioStreamIndex,
          }));
          const subtitleStreams = data.streams?.filter((s) => s.codec_type === 'subtitle') ?? [];
          const subtitleTracks: EmbeddedSubtitleTrackInfo[] = subtitleStreams.map((s, idx) => {
            const codec = s.codec_name?.toLowerCase() ?? null;
            return {
              index: idx,
              language: s.tags?.language ?? null,
              title: s.tags?.title ?? null,
              codec,
              isDefault: Boolean(s.disposition?.default),
              isForced: Boolean(s.disposition?.forced),
              isImageBased: isImageSubtitleCodec(codec),
            };
          });

          const videoCodec = videoStream?.codec_name?.toLowerCase() ?? null;
          const audioCodec = audioStream?.codec_name?.toLowerCase() ?? null;
          const audioChannels = typeof audioStream?.channels === 'number' ? audioStream.channels : null;
          const audioSampleRate = audioStream?.sample_rate
            ? Number.parseInt(audioStream.sample_rate, 10) || null
            : null;
          const audioLanguage = audioStream?.tags?.language ?? null;
          const pixelFormat = videoStream?.pix_fmt?.toLowerCase() ?? null;
          const videoProfile = videoStream?.profile ?? null;

          const badPixelOrProfile = isTenBitOrUnsupportedProfile(videoProfile, pixelFormat);
          const videoDirectOk = Boolean(videoCodec && BROWSER_DIRECT_VIDEO_CODECS.has(videoCodec) && !badPixelOrProfile);
          const videoRemuxOk = Boolean(videoCodec && BROWSER_REMUX_VIDEO_CODECS.has(videoCodec) && !badPixelOrProfile);
          const audioCodecOk = !audioCodec || BROWSER_SAFE_AUDIO_CODECS.has(audioCodec);
          const audioOddSampleRate = Boolean(
            audioSampleRate && audioSampleRate !== 48000 && audioSampleRate !== 44100
          );
          // Chromium natively decodes & downmixes multi-channel AAC/Opus/FLAC in MP4/WebM with exact sync
          // and instant Byte-Range seeking, so only force remuxing when codec or sample rate is incompatible.
          const audioOk = audioCodecOk && !audioOddSampleRate;
          const containerOk = compat === 'native';

          let recommendedMode: StreamMode = 'direct';
          let reason: string | null = null;

          if (containerOk && videoDirectOk && audioOk) {
            recommendedMode = 'direct';
          } else if (caps.ffmpegAvailable && videoRemuxOk) {
            recommendedMode = 'remux';
            if (!containerOk) {
              reason = `Remuxing .${ext ?? 'video'} container for smooth HLS playback`;
            } else if (!audioCodecOk) {
              reason = `Converting ${audioCodec?.toUpperCase()} audio to stereo 48 kHz AAC`;
            } else if (audioOddSampleRate) {
              reason = `Resampling ${audioSampleRate} Hz audio to 48 kHz AAC`;
            }
          } else if (caps.ffmpegAvailable) {
            recommendedMode = 'transcode';
            if (videoCodec && !BROWSER_DIRECT_VIDEO_CODECS.has(videoCodec)) {
              reason = `Transcoding ${videoCodec.toUpperCase()} video to H.264 for playback`;
            } else if (badPixelOrProfile) {
              reason = `Converting ${videoProfile || pixelFormat || '10-bit'} video to 8-bit H.264`;
            } else if (!containerOk) {
              reason = `Transcoding .${ext ?? 'video'} for synchronized playback`;
            } else if (!audioCodecOk) {
              reason = `Transcoding ${audioCodec?.toUpperCase()} audio to stereo 48 kHz AAC`;
            } else if (audioOddSampleRate) {
              reason = `Resampling ${audioSampleRate} Hz audio to 48 kHz AAC`;
            }
          }

          resolve({
            container: data.format?.format_name?.split(',')[0] ?? ext,
            videoCodec,
            audioCodec,
            pixelFormat,
            videoProfile,
            duration: data.format?.duration ? Number.parseFloat(data.format.duration) : null,
            width: videoStream?.width ?? null,
            height: videoStream?.height ?? null,
            bitrate: data.format?.bit_rate ? Number.parseInt(data.format.bit_rate, 10) : null,
            needsTranscode: recommendedMode !== 'direct',
            canDirectPlay: containerOk && videoDirectOk && audioOk,
            canRemuxVideo: videoRemuxOk,
            recommendedMode,
            reason,
            ffmpegAvailable: caps.ffmpegAvailable,
            audioStreamIndex,
            audioChannels,
            audioSampleRate,
            audioLanguage,
            audioTracks,
            subtitleTracks,
          });
        } catch {
          resolve(fallback);
        }
      });
    });
  }

  /**
   * Spawns a real FFmpeg live pipe producing fragmented MP4 (H.264 8-bit yuv420p + AAC)
   * playable in every Chromium / Electron HTML5 video element.
   *
   * Supports either a live Node.js Readable stream (while torrent is downloading)
   * OR a verified local file path (enabling instant random-access seeking via -ss).
   */
  createFragmentedMp4Stream(
    source: { kind: 'stream'; stream: Readable } | { kind: 'file'; filePath: string },
    options: { copyVideo?: boolean; startTimeSec?: number; audioStreamIndex?: number } = {}
  ): { process: ChildProcessWithoutNullStreams; output: Readable; getLastError: () => string } {
    const safeAudioIdx =
      typeof options.audioStreamIndex === 'number' &&
      Number.isInteger(options.audioStreamIndex) &&
      options.audioStreamIndex >= 0 &&
      options.audioStreamIndex < 64
        ? options.audioStreamIndex
        : 0;

    const args: string[] = [
      '-hide_banner',
      '-loglevel',
      'warning',
    ];

    if (source.kind === 'file') {
      if (options.startTimeSec && options.startTimeSec > 0 && Number.isFinite(options.startTimeSec)) {
        args.push('-ss', String(options.startTimeSec.toFixed(2)));
      }
      args.push('-fflags', '+discardcorrupt', '-i', source.filePath);
    } else {
      args.push(
        '-fflags',
        '+discardcorrupt',
        '-probesize',
        '6000000',
        '-analyzeduration',
        '4000000',
        '-i',
        'pipe:0'
      );
    }

    // Capital V selects the first real video track while skipping embedded attached_pic cover art.
    // Drop subtitle/data streams so MKV/AVI/MOV embedded fonts/SRT/PGS tracks cannot break MP4 muxing.
    args.push('-map', '0:V:0?', '-map', `0:a:${safeAudioIdx}?`, '-sn', '-dn');

    if (options.copyVideo) {
      args.push('-c:v', 'copy');
    } else {
      args.push(
        '-c:v',
        'libx264',
        '-preset',
        'superfast',
        '-crf',
        '23',
        '-maxrate',
        '6M',
        '-bufsize',
        '12M',
        '-profile:v',
        'main',
        '-level',
        '4.1',
        '-pix_fmt',
        'yuv420p',
        '-vf',
        "scale='min(1920,iw)':-2",
        '-g',
        '48',
        '-keyint_min',
        '48',
        '-sc_threshold',
        '0'
      );
    }

    // Normalize audio to stereo 48 kHz AAC with gentle async=1:first_pts=0 sync
    // (avoids async=1000 pitch warping while preserving initial audio offsets).
    args.push(
      '-c:a',
      'aac',
      '-b:a',
      '192k',
      '-ar',
      '48000',
      '-ac',
      '2',
      '-af',
      'aresample=async=1:first_pts=0',
      '-movflags',
      'frag_keyframe+empty_moov+default_base_moof',
      '-f',
      'mp4',
      'pipe:1'
    );

    const proc = spawn('ffmpeg', args, { shell: false });

    // Always drain stderr to prevent the 64KB pipe buffer from stalling FFmpeg mid-stream
    let stderrTail = '';
    proc.stderr.on('data', (chunk: Buffer) => {
      stderrTail = (stderrTail + chunk.toString('utf8')).slice(-2048);
    });

    if (source.kind === 'stream') {
      const inputStream = source.stream;
      inputStream.on('error', () => {
        if (!proc.killed) proc.kill('SIGKILL');
      });
      proc.stdin.on('error', () => {
        // Downstream closed early (seek / disconnect / EOF)
        inputStream.destroy();
      });
      inputStream.pipe(proc.stdin);
    }

    return {
      process: proc,
      output: proc.stdout,
      getLastError: () => stderrTail.trim(),
    };
  }

  /**
   * Extracts a single text-based embedded subtitle stream from a verified local video file
   * and converts it into sanitized WebVTT (capped at 2 MB, shell-free spawn).
   */
  async extractEmbeddedSubtitleToVtt(filePath: string, subtitleIndex: number): Promise<string> {
    if (!Number.isInteger(subtitleIndex) || subtitleIndex < 0 || subtitleIndex >= 64) {
      throw new Error('Invalid subtitle track index.');
    }
    const caps = await this.detectCapabilities();
    if (!caps.ffmpegAvailable) {
      throw new Error('FFmpeg is required to extract embedded subtitles.');
    }

    return new Promise((resolve, reject) => {
      const args = [
        '-hide_banner',
        '-loglevel',
        'error',
        '-i',
        filePath,
        '-map',
        `0:s:${subtitleIndex}`,
        '-c:s',
        'webvtt',
        '-f',
        'webvtt',
        'pipe:1',
      ];
      const proc = spawn('ffmpeg', args, { shell: false });
      const chunks: Buffer[] = [];
      let totalBytes = 0;
      let stderrTail = '';
      let settled = false;

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        if (!proc.killed) proc.kill('SIGKILL');
        reject(new Error('Subtitle extraction timed out.'));
      }, 20000);

      proc.stdout.on('data', (chunk: Buffer) => {
        if (settled) return;
        totalBytes += chunk.length;
        if (totalBytes > MAX_SUBTITLE_FILE_BYTES) {
          settled = true;
          clearTimeout(timer);
          if (!proc.killed) proc.kill('SIGKILL');
          reject(new Error('Extracted subtitle track exceeds the 2 MB limit.'));
          return;
        }
        chunks.push(chunk);
      });

      proc.stderr.on('data', (chunk: Buffer) => {
        stderrTail = (stderrTail + chunk.toString('utf8')).slice(-1024);
      });

      proc.on('error', (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      });

      proc.on('close', (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (code !== 0) {
          reject(new Error(stderrTail.trim() || 'Unable to extract this embedded subtitle track.'));
          return;
        }
        resolve(normalizeToWebVtt(Buffer.concat(chunks).toString('utf8'), 'vtt'));
      });
    });
  }

  /**
   * Spawns a progressive FFmpeg demuxer that extracts a single text-based embedded
   * subtitle track from a sequential input stream and flushes WebVTT cues live.
   */
  createLiveSubtitleStream(
    inputStream: Readable,
    subtitleIndex: number
  ): { process: ChildProcessWithoutNullStreams; output: Readable; getLastError: () => string } {
    if (!Number.isInteger(subtitleIndex) || subtitleIndex < 0 || subtitleIndex >= 64) {
      throw new Error('Invalid subtitle track index.');
    }

    const args = [
      '-hide_banner',
      '-loglevel',
      'error',
      '-fflags',
      '+discardcorrupt',
      '-probesize',
      '6000000',
      '-analyzeduration',
      '4000000',
      '-i',
      'pipe:0',
      '-map',
      `0:s:${subtitleIndex}`,
      '-vn',
      '-an',
      '-dn',
      '-c:s',
      'webvtt',
      '-flush_packets',
      '1',
      '-f',
      'webvtt',
      'pipe:1',
    ];

    const proc = spawn('ffmpeg', args, { shell: false });

    let stderrTail = '';
    proc.stderr.on('data', (chunk: Buffer) => {
      stderrTail = (stderrTail + chunk.toString('utf8')).slice(-1024);
    });

    inputStream.on('error', () => {
      if (!proc.killed) proc.kill('SIGKILL');
    });
    proc.stdin.on('error', () => {
      inputStream.destroy();
    });
    inputStream.pipe(proc.stdin);

    return {
      process: proc,
      output: proc.stdout,
      getLastError: () => stderrTail.trim(),
    };
  }
}
