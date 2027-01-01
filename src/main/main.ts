import { app, BrowserWindow, dialog, ipcMain, session, shell } from 'electron';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { StreamioCore } from '../core/StreamioCore.js';
import { registerStreamRoutes } from '../streaming/StreamServer.js';
import { isSafeHttpUrl, isValidFileIndex, isValidInfoHash, MAX_TORRENT_FILE_BYTES } from '../shared/validators.js';
import type { AddTorrentRequest, AppSettings, UpdateProgressRequest } from '../shared/types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let mainWindow: BrowserWindow | null = null;
let core: StreamioCore | null = null;
let mediaServer: http.Server | null = null;
let mediaPort = 0;

function startLocalMediaServer(streamioCore: StreamioCore): Promise<number> {
  return new Promise((resolve, reject) => {
    const serverApp = express();
    serverApp.disable('x-powered-by');
    // Allow HLS.js fetch/XHR requests from the packaged file:// renderer (opaque Origin: null)
    // to this loopback-only media server while keeping webSecurity enabled.
    serverApp.use((req, res, next) => {
      if (req.headers.origin === 'null') {
        res.setHeader('Access-Control-Allow-Origin', 'null');
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, POST, DELETE, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Range, Content-Type');
        res.setHeader('Access-Control-Expose-Headers', 'Content-Range, Accept-Ranges, Content-Length');
        if (req.method === 'OPTIONS') {
          res.status(204).end();
          return;
        }
      }
      next();
    });
    registerStreamRoutes(serverApp, streamioCore, () => `http://127.0.0.1:${mediaPort}`);

    const srv = serverApp.listen(0, '127.0.0.1', () => {
      const address = srv.address();
      if (address && typeof address === 'object') {
        mediaPort = address.port;
        mediaServer = srv;
        resolve(mediaPort);
      } else {
        reject(new Error('Failed to bind local media server port.'));
      }
    });
    srv.on('error', reject);
  });
}

function registerIpcHandlers(streamioCore: StreamioCore): void {
  ipcMain.handle('streamio:getSnapshot', () => streamioCore.getSnapshot());

  ipcMain.handle('streamio:addMagnet', (_evt, req: AddTorrentRequest) => {
    if (!req || typeof req.magnetURI !== 'string') {
      throw new Error('Invalid magnet request.');
    }
    return streamioCore.addMagnet(req);
  });

  ipcMain.handle('streamio:importTorrentBuffer', (_evt, payload: { buffer: ArrayBuffer; saveMode?: 'cache' | 'download' }) => {
    if (!payload?.buffer || payload.buffer.byteLength > MAX_TORRENT_FILE_BYTES) {
      throw new Error('Torrent file is invalid or exceeds the 5 MB size limit.');
    }
    return streamioCore.addTorrentBuffer(Buffer.from(payload.buffer), payload.saveMode);
  });

  ipcMain.handle('streamio:pickTorrentFile', async () => {
    if (!mainWindow) return { canceled: true };
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Import Torrent File',
      properties: ['openFile'],
      filters: [{ name: 'BitTorrent Files', extensions: ['torrent'] }],
    });
    if (result.canceled || !result.filePaths[0]) return { canceled: true };

    const filePath = result.filePaths[0];
    const stat = fs.statSync(filePath);
    if (stat.size > MAX_TORRENT_FILE_BYTES) {
      throw new Error('The selected .torrent file is larger than 5 MB and cannot be imported.');
    }
    const buffer = fs.readFileSync(filePath);
    const torrent = await streamioCore.addTorrentBuffer(buffer);
    return { canceled: false, torrent };
  });

  ipcMain.handle('streamio:pickDownloadFolder', async () => {
    if (!mainWindow) return { canceled: true };
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Select Cache & Download Folder',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (result.canceled || !result.filePaths[0]) return { canceled: true };
    return { canceled: false, path: result.filePaths[0] };
  });

  ipcMain.handle('streamio:selectFile', (_evt, infoHash: string, fileIndex: number) => {
    if (!isValidInfoHash(infoHash) || !isValidFileIndex(fileIndex)) {
      throw new Error('Invalid file selection.');
    }
    return streamioCore.selectFile(infoHash, fileIndex);
  });

  ipcMain.handle('streamio:pauseTorrent', (_evt, infoHash: string) => {
    if (!isValidInfoHash(infoHash)) throw new Error('Invalid torrent identifier.');
    return streamioCore.pauseTorrent(infoHash);
  });

  ipcMain.handle('streamio:resumeTorrent', (_evt, infoHash: string) => {
    if (!isValidInfoHash(infoHash)) throw new Error('Invalid torrent identifier.');
    return streamioCore.resumeTorrent(infoHash);
  });

  ipcMain.handle('streamio:removeTorrent', (_evt, infoHash: string, deleteData: boolean) => {
    if (!isValidInfoHash(infoHash)) throw new Error('Invalid torrent identifier.');
    return streamioCore.removeTorrent(infoHash, Boolean(deleteData));
  });

  ipcMain.handle('streamio:notifySeek', (_evt, infoHash: string, fileIndex: number, byteOffset: number) => {
    if (!isValidInfoHash(infoHash) || !isValidFileIndex(fileIndex) || !Number.isFinite(byteOffset)) return;
    streamioCore.notifySeek(infoHash, fileIndex, Math.max(0, byteOffset));
  });

  ipcMain.handle(
    'streamio:getStreamUrl',
    (
      _evt,
      infoHash: string,
      fileIndex: number,
      mode?: 'direct' | 'remux' | 'transcode',
      startTimeSec?: number,
      audioIndex?: number
    ) => {
      if (!isValidInfoHash(infoHash) || !isValidFileIndex(fileIndex)) {
        throw new Error('Invalid stream request.');
      }
      const params = new URLSearchParams();
      if (mode === 'remux' || mode === 'transcode') params.set('mode', mode);
      if (typeof startTimeSec === 'number' && Number.isFinite(startTimeSec) && startTimeSec > 0) {
        params.set('t', String(Math.floor(startTimeSec)));
      }
      if (typeof audioIndex === 'number' && Number.isInteger(audioIndex) && audioIndex >= 0) {
        params.set('audio', String(audioIndex));
      }
      const qs = params.toString();
      return `http://127.0.0.1:${mediaPort}/api/stream/${encodeURIComponent(infoHash)}/${fileIndex}${qs ? `?${qs}` : ''}`;
    }
  );

  ipcMain.handle(
    'streamio:startHlsSession',
    async (
      _evt,
      infoHash: string,
      fileIndex: number,
      mode: 'remux' | 'transcode',
      startTimeSec?: number,
      audioIndex?: number
    ) => {
      if (!isValidInfoHash(infoHash) || !isValidFileIndex(fileIndex)) {
        throw new Error('Invalid HLS stream request.');
      }
      const summary = streamioCore.engine.getSummary(infoHash);
      const fileInfo = summary?.files[fileIndex];
      if (!summary || !summary.metadataReady || !fileInfo) {
        throw new Error('Video file is not ready yet.');
      }
      const caps = await streamioCore.mediaPipeline.detectCapabilities();
      if (!caps.ffmpegAvailable) {
        throw new Error('FFmpeg is not installed on this system.');
      }
      const safeStart =
        typeof startTimeSec === 'number' && Number.isFinite(startTimeSec) && startTimeSec > 0
          ? Math.floor(startTimeSec)
          : 0;
      let copyVideo = mode === 'remux' && safeStart <= 0;
      let audioStreamIndex =
        typeof audioIndex === 'number' && Number.isInteger(audioIndex) && audioIndex >= 0
          ? audioIndex
          : undefined;
      const localFilePath = streamioCore.engine.getVerifiedCompleteFilePath(infoHash, fileIndex);
      if (localFilePath && caps.ffprobeAvailable && (copyVideo || audioStreamIndex === undefined)) {
        const quickProbe = await streamioCore.mediaPipeline.probeSource(localFilePath, fileInfo.name, true);
        if (copyVideo && !quickProbe.canRemuxVideo) copyVideo = false;
        if (audioStreamIndex === undefined && typeof quickProbe.audioStreamIndex === 'number') {
          audioStreamIndex = quickProbe.audioStreamIndex;
        }
      }
      const source = localFilePath
        ? { kind: 'file' as const, filePath: localFilePath }
        : (() => {
            const resStream = streamioCore.engine.getFileReadStream(infoHash, fileIndex);
            return { kind: 'stream' as const, stream: resStream.stream };
          })();
      return streamioCore.hls.startOrReuseSession({
        infoHash,
        fileIndex,
        mode: copyVideo ? 'remux' : 'transcode',
        copyVideo,
        startTimeSec: localFilePath ? safeStart : 0,
        audioStreamIndex: audioStreamIndex ?? 0,
        source,
        urlPrefix: `http://127.0.0.1:${mediaPort}`,
      });
    }
  );

  ipcMain.handle('streamio:stopHlsSession', (_evt, sessionId: string) => {
    if (typeof sessionId === 'string') {
      streamioCore.hls.destroySession(sessionId);
    }
  });

  ipcMain.handle('streamio:getTorrentSubtitle', async (_evt, infoHash: string, fileIndex: number) => {
    if (!isValidInfoHash(infoHash) || !isValidFileIndex(fileIndex)) {
      throw new Error('Invalid subtitle request.');
    }
    return streamioCore.engine.readSubtitleFileAsVtt(infoHash, fileIndex);
  });

  ipcMain.handle(
    'streamio:getEmbeddedSubtitle',
    async (_evt, infoHash: string, fileIndex: number, subtitleIndex: number) => {
      if (
        !isValidInfoHash(infoHash) ||
        !isValidFileIndex(fileIndex) ||
        !Number.isInteger(subtitleIndex) ||
        subtitleIndex < 0 ||
        subtitleIndex >= 64
      ) {
        throw new Error('Invalid embedded subtitle request.');
      }
      const summary = streamioCore.engine.getSummary(infoHash);
      const fileInfo = summary?.files[fileIndex];
      if (!summary || !summary.metadataReady || !fileInfo) {
        throw new Error('Video file not found in this torrent.');
      }
      const localFilePath = streamioCore.engine.getVerifiedCompleteFilePath(infoHash, fileIndex);
      if (!localFilePath) {
        const pct = Math.min(99, Math.round((fileInfo.progress ?? 0) * 100));
        throw new Error(
          `Embedded subtitles become available once the video finishes downloading (${pct}% done). You can upload an .srt/.vtt file or select a torrent subtitle now.`
        );
      }
      const probe = await streamioCore.mediaPipeline.probeSource(localFilePath, fileInfo.name, true);
      const track = probe.subtitleTracks?.find((t) => t.index === subtitleIndex);
      if (!track) throw new Error('Embedded subtitle track not found.');
      if (track.isImageBased) {
        throw new Error(
          `Image-based subtitles (${track.codec?.toUpperCase() || 'PGS/VobSub'}) are not supported as text overlays.`
        );
      }
      const extracted = await streamioCore.liveSubtitles.extractFromCompletedFile(
        infoHash,
        fileIndex,
        subtitleIndex,
        localFilePath
      );
      return extracted.vtt;
    }
  );

  ipcMain.handle(
    'streamio:getLiveEmbeddedSubtitle',
    async (_evt, infoHash: string, fileIndex: number, subtitleIndex: number) => {
      if (
        !isValidInfoHash(infoHash) ||
        !isValidFileIndex(fileIndex) ||
        !Number.isInteger(subtitleIndex) ||
        subtitleIndex < 0 ||
        subtitleIndex >= 64
      ) {
        throw new Error('Invalid embedded subtitle request.');
      }
      return streamioCore.getEmbeddedSubtitleLive(infoHash, fileIndex, subtitleIndex);
    }
  );

  ipcMain.handle(
    'streamio:stopLiveEmbeddedSubtitle',
    (_evt, infoHash: string, fileIndex: number, subtitleIndex?: number) => {
      if (!isValidInfoHash(infoHash) || !isValidFileIndex(fileIndex)) return;
      const safeSub =
        subtitleIndex !== undefined && Number.isInteger(subtitleIndex) && subtitleIndex >= 0 && subtitleIndex < 64
          ? subtitleIndex
          : undefined;
      streamioCore.stopLiveEmbeddedSubtitle(infoHash, fileIndex, safeSub);
    }
  );

  ipcMain.handle('streamio:probeMedia', async (_evt, infoHash: string, fileIndex: number) => {
    if (!isValidInfoHash(infoHash) || !isValidFileIndex(fileIndex)) {
      throw new Error('Invalid media probe request.');
    }
    const summary = streamioCore.engine.getSummary(infoHash);
    const fileInfo = summary?.files[fileIndex];
    if (!summary || !fileInfo) throw new Error('Video file not found.');
    const localFilePath = streamioCore.engine.getVerifiedCompleteFilePath(infoHash, fileIndex);
    if (localFilePath) {
      return streamioCore.mediaPipeline.probeSource(localFilePath, fileInfo.name, true);
    }
    return streamioCore.mediaPipeline.probeSource(
      `http://127.0.0.1:${mediaPort}/api/stream/${encodeURIComponent(infoHash)}/${fileIndex}`,
      fileInfo.name,
      false
    );
  });

  ipcMain.handle('streamio:updateLibraryProgress', (_evt, req: UpdateProgressRequest) => {
    if (!req || !isValidInfoHash(req.infoHash) || !isValidFileIndex(req.fileIndex)) {
      throw new Error('Invalid progress update.');
    }
    return streamioCore.updateLibraryProgress(req);
  });

  ipcMain.handle('streamio:removeLibraryEntry', (_evt, infoHash: string, fileIndex?: number) => {
    if (!isValidInfoHash(infoHash)) throw new Error('Invalid library identifier.');
    streamioCore.removeLibraryEntry(infoHash, fileIndex);
  });

  ipcMain.handle('streamio:updateSettings', (_evt, partial: Partial<AppSettings>) => {
    if (!partial || typeof partial !== 'object') throw new Error('Invalid settings payload.');
    return streamioCore.updateSettings(partial);
  });

  ipcMain.handle('streamio:clearCache', () => streamioCore.clearCache());
}

async function createWindow(): Promise<void> {
  const windowIconPath = path.join(app.getAppPath(), 'build', 'icon.png');
  mainWindow = new BrowserWindow({
    width: 1380,
    height: 860,
    minWidth: 1024,
    minHeight: 680,
    backgroundColor: '#0B0C0F',
    title: 'CineFlow',
    ...(fs.existsSync(windowIconPath) ? { icon: windowIconPath } : {}),
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '../preload/preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });

  // Restrict external links to safe http/https URLs in system browser
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeHttpUrl(url)) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  const isDevLoad = Boolean(devUrl && isSafeHttpUrl(devUrl));
  const indexHtmlPath = path.join(app.getAppPath(), 'dist', 'index.html');

  // Block unexpected navigation away from our local app; safe http/https links open externally.
  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    if (isDevLoad && devUrl) {
      try {
        if (new URL(targetUrl).origin === new URL(devUrl).origin) return;
      } catch {
        // Fall through to prevent navigation
      }
    } else {
      try {
        const target = new URL(targetUrl);
        if (target.protocol === 'file:' && path.resolve(fileURLToPath(target)) === path.resolve(indexHtmlPath)) {
          return;
        }
      } catch {
        // Fall through to prevent navigation
      }
    }
    event.preventDefault();
    if (isSafeHttpUrl(targetUrl)) {
      shell.openExternal(targetUrl);
    }
  });

  if (isDevLoad && devUrl) {
    await mainWindow.loadURL(devUrl);
  } else {
    await mainWindow.loadFile(indexHtmlPath);
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(async () => {
  const userDataDir = app.getPath('userData');
  const cacheBaseDir = path.join(app.getPath('temp'), 'streamio-storage');

  core = new StreamioCore({
    dataDir: userDataDir,
    defaultDownloadPath: cacheBaseDir,
    runtime: 'electron',
  });

  await startLocalMediaServer(core);
  registerIpcHandlers(core);

  // Enforce a strict Content-Security-Policy on packaged file:// documents.
  // Scoped strictly to our ephemeral loopback media port; no unsafe-eval or inline scripts.
  const mediaOrigin = `http://127.0.0.1:${mediaPort}`;
  const csp = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    "img-src 'self' data: blob:",
    `media-src 'self' blob: ${mediaOrigin}`,
    `connect-src 'self' ${mediaOrigin}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');

  session.defaultSession.webRequest.onHeadersReceived({ urls: ['file://*/*'] }, (details, callback) => {
    callback({
      responseHeaders: {
        ...(details.responseHeaders ?? {}),
        'Content-Security-Policy': [csp],
      },
    });
  });

  core.on('snapshot', (snapshot) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('streamio:snapshot', snapshot);
    }
  });

  await createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', async () => {
  if (mediaServer) {
    mediaServer.close();
    mediaServer = null;
  }
  if (core) {
    await core.shutdown();
    core = null;
  }
});
