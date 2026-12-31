# JustStreamIt

Desktop BitTorrent video streaming application powered by **Electron**, **React**, **TypeScript**, **Vite**, **WebTorrent**, **Node.js**, and optional **FFmpeg** live compatibility streaming.

## Architecture

- `src/renderer/` — React interface (Home, Streaming, Library, Active Downloads, Settings)
- `src/player/` — Custom HTML5 cinema video player with piece-map timeline and keyboard shortcuts
- `src/torrent/` — Real Node.js WebTorrent engine with sequential piece prioritization and seeking
- `src/streaming/` — HTTP Byte-Range (`206 Partial Content`) media server and FFmpeg fragmented-MP4 pipeline
- `src/library/` — Persistent local library and playback resume history
- `src/settings/` — Persistent app settings, bandwidth caps, and cache configuration
- `src/core/` — Unified `StreamioCore` facade shared by both Electron and the local server
- `src/main/` — Electron main process (`contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`)
- `src/preload/` — Secure IPC bridge exposing `window.streamio`
- `src/shared/` — Shared types, validators, and formatters
- `server.ts` — Express server running the same `StreamioCore` engine for browser preview and development

## Running Locally (Web / Dev Preview)

```bash
npm install
npm run dev
```

Open `http://localhost:3000`.

## Running as a Windows / Desktop Electron App

Install the desktop packaging tools (kept separate from the lightweight web runtime):

```bash
npm install --save-dev electron electron-builder
```

Build the frontend and Electron main/preload bundles, then launch Electron:

```bash
npm run build
npm run build:electron
npx electron .
```

## Building the Windows 10 / 11 Executable

```bash
npm run dist:win
```

Output installers (`.exe` NSIS setup and portable executable) are created inside the `release/` directory.

## Optional: FFmpeg for MKV / AVI / MOV Compatibility

JustStreamIt plays MP4 and WebM natively via HTTP Byte-Range requests. Installing [FFmpeg](https://ffmpeg.org/) and ensuring `ffmpeg` / `ffprobe` are on your system `PATH` enables automatic live fragmented-MP4 remuxing and transcoding for MKV, MOV, AVI, and non-native audio codecs.

## Security & Privacy Notes

- Electron runs with `contextIsolation: true`, `nodeIntegration: false`, and `sandbox: true`.
- Torrent files are never executed and no analytics or telemetry are collected.
- Use JustStreamIt only to stream media you have permission to access.
