import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import multer from 'multer';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { StreamioCore } from './src/core/StreamioCore.js';
import { registerStreamRoutes } from './src/streaming/StreamServer.js';
import { isValidFileIndex, isValidInfoHash, MAX_TORRENT_FILE_BYTES } from './src/shared/validators.js';
import type { AppSettings, UpdateProgressRequest } from './src/shared/types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function getArgValue(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && idx + 1 < process.argv.length) {
    return process.argv[idx + 1];
  }
  const prefix = `${flag}=`;
  const eq = process.argv.find((arg) => arg.startsWith(prefix));
  return eq ? eq.slice(prefix.length) : undefined;
}

const rawPort = getArgValue('--port') ?? process.env.PORT ?? '3000';
const parsedPort = Number.parseInt(rawPort, 10);
const PORT = Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort < 65536 ? parsedPort : 3000;
const HOST = getArgValue('--host') ?? process.env.HOST ?? '0.0.0.0';
const isProd = process.env.NODE_ENV === 'production';

async function startServer(): Promise<void> {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  const dataDir = path.resolve(__dirname, '.streamio-data');
  const downloadDir = path.resolve(__dirname, '.streamio-storage');

  const core = new StreamioCore({
    dataDir,
    defaultDownloadPath: downloadDir,
    runtime: 'web-server',
  });

  core.engine.on('engineError', (message: string) => {
    console.error('JustStreamIt torrent engine error:', message);
  });

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_TORRENT_FILE_BYTES, files: 1 },
  });

  // SSE subscribers for real-time torrent telemetry pushes
  const sseClients = new Set<Response>();
  core.on('snapshot', (snapshot) => {
    const payload = `data: ${JSON.stringify(snapshot)}\n\n`;
    for (const res of sseClients) {
      try {
        res.write(payload);
      } catch {
        sseClients.delete(res);
      }
    }
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, runtime: 'web-server' });
  });

  app.get('/api/snapshot', (_req, res) => {
    res.json(core.getSnapshot());
  });

  app.get('/api/events', (req, res) => {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    });
    res.flushHeaders?.();
    res.write(`data: ${JSON.stringify(core.getSnapshot())}\n\n`);
    sseClients.add(res);

    const keepAlive = setInterval(() => {
      try {
        res.write(': keepalive\n\n');
      } catch {
        clearInterval(keepAlive);
      }
    }, 20000);

    req.on('close', () => {
      clearInterval(keepAlive);
      sseClients.delete(res);
    });
  });

  app.post('/api/torrents/magnet', async (req: Request, res: Response) => {
    try {
      const magnetURI = typeof req.body?.magnetURI === 'string' ? req.body.magnetURI : '';
      const saveMode = req.body?.saveMode === 'download' ? 'download' : 'cache';
      const torrent = await core.addMagnet({ magnetURI, saveMode });
      res.status(201).json(torrent);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to add magnet link.';
      res.status(400).json({ error: message });
    }
  });

  app.post('/api/torrents/file', upload.single('torrent'), async (req: Request, res: Response) => {
    try {
      if (!req.file?.buffer) {
        res.status(400).json({ error: 'Please select a valid .torrent file to import.' });
        return;
      }
      const saveMode = req.body?.saveMode === 'download' ? 'download' : 'cache';
      const torrent = await core.addTorrentBuffer(req.file.buffer, saveMode);
      res.status(201).json(torrent);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to import .torrent file.';
      res.status(400).json({ error: message });
    }
  });

  app.post('/api/torrents/:infoHash/select-file', (req: Request, res: Response) => {
    const infoHash = String(req.params.infoHash ?? '');
    const fileIndex = req.body?.fileIndex;
    if (!isValidInfoHash(infoHash) || !isValidFileIndex(fileIndex)) {
      res.status(400).json({ error: 'Invalid torrent identifier or file index.' });
      return;
    }
    try {
      res.json(core.selectFile(infoHash, fileIndex));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to select file.' });
    }
  });

  app.post('/api/torrents/:infoHash/pause', (req: Request, res: Response) => {
    const infoHash = String(req.params.infoHash ?? '');
    if (!isValidInfoHash(infoHash)) {
      res.status(400).json({ error: 'Invalid torrent identifier.' });
      return;
    }
    try {
      res.json(core.pauseTorrent(infoHash));
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Torrent not found.' });
    }
  });

  app.post('/api/torrents/:infoHash/resume', (req: Request, res: Response) => {
    const infoHash = String(req.params.infoHash ?? '');
    if (!isValidInfoHash(infoHash)) {
      res.status(400).json({ error: 'Invalid torrent identifier.' });
      return;
    }
    try {
      res.json(core.resumeTorrent(infoHash));
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Torrent not found.' });
    }
  });

  app.post('/api/torrents/:infoHash/seek', (req: Request, res: Response) => {
    const infoHash = String(req.params.infoHash ?? '');
    const fileIndex = req.body?.fileIndex;
    const byteOffset = Number(req.body?.byteOffset);
    if (!isValidInfoHash(infoHash) || !isValidFileIndex(fileIndex) || !Number.isFinite(byteOffset)) {
      res.status(400).json({ error: 'Invalid seek request.' });
      return;
    }
    core.notifySeek(infoHash, fileIndex, Math.max(0, byteOffset));
    res.json({ ok: true });
  });

  app.delete('/api/torrents/:infoHash', async (req: Request, res: Response) => {
    const infoHash = String(req.params.infoHash ?? '');
    if (!isValidInfoHash(infoHash)) {
      res.status(400).json({ error: 'Invalid torrent identifier.' });
      return;
    }
    const deleteData = req.query.deleteData === 'true';
    try {
      await core.removeTorrent(infoHash, deleteData);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to remove torrent.' });
    }
  });

  app.post('/api/library/progress', (req: Request, res: Response) => {
    const payload = req.body as UpdateProgressRequest;
    if (!payload || !isValidInfoHash(payload.infoHash) || !isValidFileIndex(payload.fileIndex)) {
      res.status(400).json({ error: 'Invalid progress update payload.' });
      return;
    }
    res.json(core.updateLibraryProgress(payload));
  });

  app.delete('/api/library/:infoHash', (req: Request, res: Response) => {
    const infoHash = String(req.params.infoHash ?? '');
    if (!isValidInfoHash(infoHash)) {
      res.status(400).json({ error: 'Invalid library identifier.' });
      return;
    }
    const rawFileIndex = req.query.fileIndex;
    const fileIndex = rawFileIndex !== undefined ? Number.parseInt(String(rawFileIndex), 10) : undefined;
    core.removeLibraryEntry(infoHash, Number.isInteger(fileIndex) ? fileIndex : undefined);
    res.json({ ok: true });
  });

  app.patch('/api/settings', (req: Request, res: Response) => {
    const partial = req.body as Partial<AppSettings>;
    if (!partial || typeof partial !== 'object') {
      res.status(400).json({ error: 'Invalid settings update.' });
      return;
    }
    res.json(core.updateSettings(partial));
  });

  app.post('/api/storage/clear-cache', async (_req: Request, res: Response) => {
    try {
      const result = await core.clearCache();
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to clear cache.' });
    }
  });

  // Register real HTTP Byte-Range streaming + FFmpeg transcode pipeline
  registerStreamRoutes(app, core, () => `http://127.0.0.1:${PORT}`);

  // Handle multer upload errors cleanly
  app.use((err: Error, _req: Request, res: Response, next: (e?: unknown) => void) => {
    if (err?.message?.includes('File too large')) {
      res.status(413).json({ error: 'The selected .torrent file exceeds the 5 MB limit.' });
      return;
    }
    if (err) {
      res.status(400).json({ error: err.message || 'Request failed.' });
      return;
    }
    next();
  });

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });

    // Vite 8 injects /@vite/client even when hmr/ws are disabled, which tries to connect to port 24678
    // and throws an unhandled "WebSocket closed without opened." rejection behind proxied previews.
    // Serve a clean WebSocket-free shim that preserves CSS injection and module hot-context APIs.
    app.get('/@vite/client', (_req, res) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.send(`
const sheetsMap = new Map();

export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  }
  style.textContent = content;
}

export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}

export function injectQuery(url, queryToInject) {
  if (!url.startsWith('.') && !url.startsWith('/')) return url;
  const parts = url.split('?');
  return parts[0] + '?' + queryToInject + (parts[1] ? '&' + parts[1] : '');
}

export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}

export class ErrorOverlay extends HTMLElement {}
`);
    });

    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (req, res) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'API route not found.' });
        return;
      }
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(500).send('Build output not found. Run npm run build first.');
      }
    });
  }

  const server = app.listen(PORT, HOST, () => {
    console.log(`JustStreamIt backend running at http://localhost:${PORT}`);
  });

  server.on('error', (err: Error) => {
    console.error('JustStreamIt HTTP server error:', err);
    process.exit(1);
  });

  let shuttingDown = false;
  const gracefulShutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    const forceExit = setTimeout(() => process.exit(0), 2500);
    forceExit.unref?.();
    for (const res of sseClients) {
      try {
        res.end();
      } catch {
        // Ignore closed SSE connections
      }
    }
    sseClients.clear();
    server.close();
    server.closeAllConnections?.();
    try {
      await core.shutdown();
    } catch {
      // Ignore teardown errors during shutdown
    }
    clearTimeout(forceExit);
    process.exit(0);
  };

  process.on('SIGTERM', gracefulShutdown);
  process.on('SIGINT', gracefulShutdown);
}

startServer().catch((err) => {
  console.error('Failed to start JustStreamIt server:', err);
  process.exit(1);
});
