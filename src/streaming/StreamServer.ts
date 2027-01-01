import type { Request, Response } from 'express';
import { getVideoMimeType, isValidInfoHash } from '../shared/validators.js';
import type { StreamMode } from '../shared/types.js';
import type { StreamioCore } from '../core/StreamioCore.js';

/**
 * Registers HTTP streaming & media probe routes on an Express app/router.
 * Streams directly from WebTorrent file.createReadStream({ start, end })
 * with full HTTP Byte-Range (206 Partial Content) support, clean HEAD handling,
 * and optional live FFmpeg fragmented-MP4 remuxing or universal H.264 transcoding.
 */
export function registerStreamRoutes(
  app: {
    get: (path: string, handler: (req: Request, res: Response) => void | Promise<void>) => unknown;
    post: (path: string, handler: (req: Request, res: Response) => void | Promise<void>) => unknown;
    delete: (path: string, handler: (req: Request, res: Response) => void | Promise<void>) => unknown;
  },
  core: StreamioCore,
  getLocalBaseUrl: (req: Request) => string
): void {
  // Serve torrent sidecar subtitle files (.srt/.vtt/.ass/.ssa) normalized to clean WebVTT
  app.get('/api/subtitles/:infoHash/torrent/:fileIndex', async (req: Request, res: Response) => {
    const infoHash = String(req.params.infoHash ?? '').trim();
    const fileIndex = Number.parseInt(String(req.params.fileIndex ?? ''), 10);
    if (!isValidInfoHash(infoHash) || !Number.isInteger(fileIndex) || fileIndex < 0) {
      res.status(400).json({ error: 'Invalid subtitle request.' });
      return;
    }
    try {
      const vtt = await core.engine.readSubtitleFileAsVtt(infoHash, fileIndex);
      res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(vtt);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to load subtitle file.';
      const status = message.includes('2 MB')
        ? 413
        : message.includes('not found') || message.includes('no longer active')
          ? 404
          : 500;
      res.status(status).json({ error: message });
    }
  });

  // Progressive live extraction for embedded text-based subtitles while downloading
  app.get('/api/subtitles/:infoHash/:fileIndex/embedded/:subtitleIndex/live', async (req: Request, res: Response) => {
    const infoHash = String(req.params.infoHash ?? '').trim();
    const fileIndex = Number.parseInt(String(req.params.fileIndex ?? ''), 10);
    const subtitleIndex = Number.parseInt(String(req.params.subtitleIndex ?? ''), 10);
    if (
      !isValidInfoHash(infoHash) ||
      !Number.isInteger(fileIndex) ||
      fileIndex < 0 ||
      !Number.isInteger(subtitleIndex) ||
      subtitleIndex < 0 ||
      subtitleIndex >= 64
    ) {
      res.status(400).json({ error: 'Invalid embedded subtitle request.' });
      return;
    }
    try {
      const result = await core.getEmbeddedSubtitleLive(infoHash, fileIndex, subtitleIndex);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to extract embedded subtitle.';
      const status = message.includes('not found') ? 404 : message.includes('2 MB') ? 413 : 500;
      res.status(status).json({ error: message });
    }
  });

  app.delete('/api/subtitles/:infoHash/:fileIndex/embedded', (req: Request, res: Response) => {
    const infoHash = String(req.params.infoHash ?? '').trim();
    const fileIndex = Number.parseInt(String(req.params.fileIndex ?? ''), 10);
    const rawSub = req.query.subtitleIndex;
    const subtitleIndex = rawSub !== undefined ? Number.parseInt(String(rawSub), 10) : undefined;
    if (!isValidInfoHash(infoHash) || !Number.isInteger(fileIndex) || fileIndex < 0) {
      res.status(400).json({ error: 'Invalid embedded subtitle request.' });
      return;
    }
    core.stopLiveEmbeddedSubtitle(
      infoHash,
      fileIndex,
      subtitleIndex !== undefined && Number.isInteger(subtitleIndex) ? subtitleIndex : undefined
    );
    res.json({ ok: true });
  });

  // Extract text-based embedded subtitles from completed local video files as clean WebVTT
  app.get('/api/subtitles/:infoHash/:fileIndex/embedded/:subtitleIndex', async (req: Request, res: Response) => {
    const infoHash = String(req.params.infoHash ?? '').trim();
    const fileIndex = Number.parseInt(String(req.params.fileIndex ?? ''), 10);
    const subtitleIndex = Number.parseInt(String(req.params.subtitleIndex ?? ''), 10);
    if (
      !isValidInfoHash(infoHash) ||
      !Number.isInteger(fileIndex) ||
      fileIndex < 0 ||
      !Number.isInteger(subtitleIndex) ||
      subtitleIndex < 0 ||
      subtitleIndex >= 64
    ) {
      res.status(400).json({ error: 'Invalid embedded subtitle request.' });
      return;
    }
    try {
      const cached = core.liveSubtitles.getCached(infoHash, fileIndex, subtitleIndex);
      if (cached) {
        res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.send(cached.vtt);
        return;
      }

      const summary = core.engine.getSummary(infoHash);
      const fileInfo = summary?.files[fileIndex];
      if (!summary || !summary.metadataReady || !fileInfo) {
        res.status(404).json({ error: 'Video file not found in this torrent.' });
        return;
      }

      const localFilePath = core.engine.getVerifiedCompleteFilePath(infoHash, fileIndex);
      if (!localFilePath) {
        const pct = Math.min(99, Math.round((fileInfo.progress ?? 0) * 100));
        res.status(409).json({
          error: `Embedded subtitles load once this video finishes downloading (${pct}% done). Sidecar files and uploaded .srt/.vtt work immediately.`,
        });
        return;
      }

      const probe = await core.mediaPipeline.probeSource(localFilePath, fileInfo.name, true);
      const track = probe.subtitleTracks?.find((t) => t.index === subtitleIndex);
      if (!track) {
        res.status(404).json({ error: 'Embedded subtitle track not found.' });
        return;
      }
      if (track.isImageBased) {
        res.status(422).json({
          error: `Image-based subtitles (${track.codec?.toUpperCase() || 'PGS/VobSub'}) are not supported as text overlays.`,
        });
        return;
      }

      const extracted = await core.liveSubtitles.extractFromCompletedFile(
        infoHash,
        fileIndex,
        subtitleIndex,
        localFilePath
      );
      res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(extracted.vtt);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to extract embedded subtitle.';
      const status = message.includes('2 MB') ? 413 : 500;
      res.status(status).json({ error: message });
    }
  });

  // Real FFmpeg MPEG-TS HLS session routes for A/V-synced non-native streaming & instant buffered seeking
  app.post('/api/hls/start', async (req: Request, res: Response) => {
    try {
      const infoHash = String(req.body?.infoHash ?? '').trim();
      const fileIndex = Number(req.body?.fileIndex);
      const mode: 'remux' | 'transcode' = req.body?.mode === 'remux' ? 'remux' : 'transcode';
      const rawStart = Number(req.body?.startTimeSec ?? 0);
      const startTimeSec = Number.isFinite(rawStart) && rawStart > 0 ? Math.floor(rawStart) : 0;
      const rawAudio = req.body?.audioIndex !== undefined ? Number(req.body.audioIndex) : NaN;
      let audioStreamIndex =
        Number.isInteger(rawAudio) && rawAudio >= 0 && rawAudio < 64 ? rawAudio : undefined;

      if (!isValidInfoHash(infoHash) || !Number.isInteger(fileIndex) || fileIndex < 0) {
        res.status(400).json({ error: 'Invalid torrent identifier or file index.' });
        return;
      }

      const summary = core.engine.getSummary(infoHash);
      if (!summary || !summary.metadataReady) {
        res.status(404).json({ error: 'Torrent metadata is not ready yet.' });
        return;
      }
      const fileInfo = summary.files[fileIndex];
      if (!fileInfo) {
        res.status(404).json({ error: 'Video file not found in this torrent.' });
        return;
      }

      const caps = await core.mediaPipeline.detectCapabilities();
      if (!caps.ffmpegAvailable) {
        res.status(501).json({
          error: 'FFmpeg is not installed on this system. Install FFmpeg to stream non-native video codecs.',
        });
        return;
      }

      let copyVideo = mode === 'remux' && startTimeSec <= 0;
      const localFilePath = core.engine.getVerifiedCompleteFilePath(infoHash, fileIndex);
      if (localFilePath && caps.ffprobeAvailable && (copyVideo || audioStreamIndex === undefined)) {
        const quickProbe = await core.mediaPipeline.probeSource(localFilePath, fileInfo.name, true);
        if (copyVideo && !quickProbe.canRemuxVideo) copyVideo = false;
        if (audioStreamIndex === undefined && typeof quickProbe.audioStreamIndex === 'number') {
          audioStreamIndex = quickProbe.audioStreamIndex;
        }
      }

      const source = localFilePath
        ? { kind: 'file' as const, filePath: localFilePath }
        : (() => {
            const resStream = core.engine.getFileReadStream(infoHash, fileIndex);
            return { kind: 'stream' as const, stream: resStream.stream };
          })();

      const session = await core.hls.startOrReuseSession({
        infoHash,
        fileIndex,
        mode: copyVideo ? 'remux' : 'transcode',
        copyVideo,
        startTimeSec: localFilePath ? startTimeSec : 0,
        audioStreamIndex: audioStreamIndex ?? 0,
        source,
      });

      res.json(session);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to start HLS stream.';
      const status = message.includes('superseded') ? 409 : 500;
      res.status(status).json({ error: message });
    }
  });

  app.get('/api/hls/:sessionId/playlist.m3u8', (req: Request, res: Response) => {
    const sessionId = String(req.params.sessionId ?? '');
    const playlist = core.hls.getPlaylist(sessionId);
    if (!playlist) {
      res.status(404).end();
      return;
    }
    res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(playlist.content);
  });

  app.get('/api/hls/:sessionId/:segment', (req: Request, res: Response) => {
    const sessionId = String(req.params.sessionId ?? '');
    const segment = String(req.params.segment ?? '');
    const segPath = core.hls.getSegmentPath(sessionId, segment);
    if (!segPath) {
      res.status(404).end();
      return;
    }
    res.setHeader('Content-Type', 'video/mp2t');
    res.setHeader('Cache-Control', 'public, max-age=3600, immutable');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.sendFile(segPath);
  });

  app.delete('/api/hls/:sessionId', (req: Request, res: Response) => {
    const sessionId = String(req.params.sessionId ?? '');
    core.hls.destroySession(sessionId);
    res.json({ ok: true });
  });

  app.get('/api/stream/:infoHash/:fileIndex', async (req: Request, res: Response) => {
    const infoHash = String(req.params.infoHash ?? '').trim();
    const fileIndex = Number.parseInt(String(req.params.fileIndex ?? ''), 10);
    const rawMode = String(req.query.mode ?? 'direct');
    const mode: StreamMode =
      rawMode === 'transcode' ? 'transcode' : rawMode === 'remux' ? 'remux' : 'direct';
    const startTimeParam = Number.parseFloat(String(req.query.t ?? '0'));
    const startTimeSec = Number.isFinite(startTimeParam) && startTimeParam > 0 ? startTimeParam : 0;
    const rawAudioParam = req.query.audio !== undefined ? Number.parseInt(String(req.query.audio), 10) : NaN;
    let audioStreamIndex =
      Number.isInteger(rawAudioParam) && rawAudioParam >= 0 && rawAudioParam < 64
        ? rawAudioParam
        : undefined;

    if (!isValidInfoHash(infoHash) || !Number.isInteger(fileIndex) || fileIndex < 0) {
      res.status(400).json({ error: 'Invalid torrent identifier or file index.' });
      return;
    }

    try {
      const summary = core.engine.getSummary(infoHash);
      if (!summary || !summary.metadataReady) {
        res.status(404).json({ error: 'Torrent metadata is not ready yet.' });
        return;
      }

      const fileInfo = summary.files[fileIndex];
      if (!fileInfo) {
        res.status(404).json({ error: 'Video file not found in this torrent.' });
        return;
      }

      const totalLength = fileInfo.length;
      const mimeType = getVideoMimeType(fileInfo.name);

      // Handle HEAD requests cleanly without opening WebTorrent streams or spawning FFmpeg
      if (req.method === 'HEAD') {
        res.setHeader('Accept-Ranges', mode === 'direct' ? 'bytes' : 'none');
        res.setHeader('Content-Type', mode === 'direct' ? mimeType : 'video/mp4');
        if (mode === 'direct') {
          res.setHeader('Content-Length', String(totalLength));
        }
        res.status(200).end();
        return;
      }

      // Live FFmpeg compatibility pipeline (remux = -c:v copy for verified 8-bit H.264;
      // transcode = full libx264 8-bit yuv420p for HEVC, 10-bit H.264, MPEG-4, AVI, WMV, etc.)
      if (mode === 'remux' || mode === 'transcode') {
        const caps = await core.mediaPipeline.detectCapabilities();
        if (!caps.ffmpegAvailable) {
          res.status(501).json({
            error: 'FFmpeg is not installed on this system. Install FFmpeg to stream non-native video codecs.',
          });
          return;
        }

        // Only allow copyVideo if the caller explicitly chose 'remux' and we are not seeking mid-file
        // (-ss before -i with -c:v copy snaps video back to the previous keyframe while audio seeks accurately, causing A/V desync).
        let copyVideo = mode === 'remux' && startTimeSec <= 0;

        // Prefer verified local file path when download is complete so FFmpeg gets instant random-access seeking
        const localFilePath = core.engine.getVerifiedCompleteFilePath(infoHash, fileIndex);
        if (localFilePath && caps.ffprobeAvailable && (copyVideo || audioStreamIndex === undefined)) {
          const quickProbe = await core.mediaPipeline.probeSource(localFilePath, fileInfo.name, true);
          if (copyVideo && !quickProbe.canRemuxVideo) {
            copyVideo = false;
          }
          if (audioStreamIndex === undefined && typeof quickProbe.audioStreamIndex === 'number') {
            audioStreamIndex = quickProbe.audioStreamIndex;
          }
        }

        let inputStream: ReturnType<typeof core.engine.getFileReadStream>['stream'] | null = null;
        const source = localFilePath
          ? { kind: 'file' as const, filePath: localFilePath }
          : (() => {
              const resStream = core.engine.getFileReadStream(infoHash, fileIndex);
              inputStream = resStream.stream;
              return { kind: 'stream' as const, stream: resStream.stream };
            })();

        const { process: ffProc, output } = core.mediaPipeline.createFragmentedMp4Stream(source, {
          copyVideo,
          startTimeSec: localFilePath ? startTimeSec : 0,
          audioStreamIndex: audioStreamIndex ?? 0,
        });

        res.writeHead(200, {
          'Content-Type': 'video/mp4',
          'Transfer-Encoding': 'chunked',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        });

        let closed = false;
        const cleanup = () => {
          if (closed) return;
          closed = true;
          if (inputStream) {
            inputStream.destroy();
            inputStream = null;
          }
          if (!ffProc.killed) {
            ffProc.kill('SIGKILL');
          }
        };

        res.on('close', cleanup);
        res.on('error', cleanup);
        output.on('error', cleanup);
        output.pipe(res);
        return;
      }

      // Direct progressive byte-range streaming straight from WebTorrent pieces
      const rangeHeader = req.headers.range;

      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Content-Type', mimeType);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');

      if (!rangeHeader) {
        const { stream } = core.engine.getFileReadStream(infoHash, fileIndex, {
          start: 0,
          end: Math.max(0, totalLength - 1),
        });
        res.writeHead(200, { 'Content-Length': String(totalLength) });
        const cleanup = () => stream.destroy();
        res.on('close', cleanup);
        stream.on('error', () => {
          if (!res.headersSent) res.status(500).end();
          else res.end();
        });
        stream.pipe(res);
        return;
      }

      const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
      if (!match) {
        res.status(416).setHeader('Content-Range', `bytes */${totalLength}`).end();
        return;
      }

      const startStr = match[1];
      const endStr = match[2];

      let start: number;
      let end: number;

      if (startStr === '' && endStr !== '') {
        const suffixLength = Number.parseInt(endStr, 10);
        start = Math.max(0, totalLength - suffixLength);
        end = totalLength - 1;
      } else {
        start = startStr ? Number.parseInt(startStr, 10) : 0;
        // Cap open-ended single-response chunk size to 4MB to keep seeking snappy and memory flat
        const maxChunk = 4 * 1024 * 1024;
        end = endStr
          ? Number.parseInt(endStr, 10)
          : Math.min(totalLength - 1, start + maxChunk - 1);
      }

      if (
        !Number.isFinite(start) ||
        !Number.isFinite(end) ||
        start < 0 ||
        end < start ||
        start >= totalLength
      ) {
        res.status(416).setHeader('Content-Range', `bytes */${totalLength}`).end();
        return;
      }

      end = Math.min(end, totalLength - 1);
      const chunkLength = end - start + 1;

      const { stream } = core.engine.getFileReadStream(infoHash, fileIndex, { start, end });

      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${totalLength}`,
        'Content-Length': String(chunkLength),
      });

      const cleanup = () => stream.destroy();
      res.on('close', cleanup);
      stream.on('error', () => {
        if (!res.headersSent) res.status(500).end();
        else res.end();
      });
      stream.pipe(res);
    } catch (err) {
      if (!res.headersSent) {
        const message = err instanceof Error ? err.message : 'Unable to stream video.';
        res.status(500).json({ error: message });
      } else {
        res.end();
      }
    }
  });

  app.get('/api/stream/:infoHash/:fileIndex/probe', async (req: Request, res: Response) => {
    const infoHash = String(req.params.infoHash ?? '').trim();
    const fileIndex = Number.parseInt(String(req.params.fileIndex ?? ''), 10);
    if (!isValidInfoHash(infoHash) || !Number.isInteger(fileIndex) || fileIndex < 0) {
      res.status(400).json({ error: 'Invalid torrent identifier or file index.' });
      return;
    }

    try {
      const summary = core.engine.getSummary(infoHash);
      if (!summary || !summary.metadataReady) {
        res.status(404).json({ error: 'Torrent metadata is not ready yet.' });
        return;
      }
      const fileInfo = summary.files[fileIndex];
      if (!fileInfo) {
        res.status(404).json({ error: 'Video file not found in this torrent.' });
        return;
      }

      const localFilePath = core.engine.getVerifiedCompleteFilePath(infoHash, fileIndex);
      if (localFilePath) {
        const probe = await core.mediaPipeline.probeSource(localFilePath, fileInfo.name, true);
        res.json(probe);
        return;
      }

      const localBaseUrl = getLocalBaseUrl(req);
      const probe = await core.mediaPipeline.probeSource(
        `${localBaseUrl}/api/stream/${encodeURIComponent(infoHash)}/${fileIndex}`,
        fileInfo.name,
        false
      );
      res.json(probe);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Media probe failed.';
      res.status(500).json({ error: message });
    }
  });
}
