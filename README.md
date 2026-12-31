# JustStreamIt

JustStreamIt is a desktop BitTorrent video streaming app built with Electron, React, TypeScript, WebTorrent, Express, FFmpeg, and HLS.js. Paste a magnet link or open a `.torrent` file to start watching immediately with synchronized audio, multi-track audio switching, customizable subtitles, and a persistent local library.

> **Legal Notice:** Only stream and download media that you own or have permission to access (such as public-domain, Creative Commons, or open-source releases).

---

## Features

- **Instant Torrent Streaming:** Sequential piece prioritization lets playback begin before the full download finishes.
- **Adaptive Playback Modes:**
  - **Direct:** HTTP Byte-Range streaming (`206 Partial Content`) for browser-native `.mp4`, `.m4v`, `.webm`, and `.ogv` files with instant seeking anywhere in the timeline.
  - **Remux (HLS):** Fast H.264 video copy with stereo 48 kHz AAC audio in MPEG-TS HLS for `.mkv` and `.mov` files containing 8-bit H.264 video.
  - **Transcode (HLS):** Live `libx264` 8-bit `yuv420p` + stereo 48 kHz AAC in MPEG-TS HLS for HEVC/H.265, 10-bit H.264, `.avi`, `.wmv`, and other non-native formats.
- **Audio & Video Sync:** Uses atomic HLS segment writes and audio drift resampling (`aresample=async=1:first_pts=0`) to keep audio locked to video across seeks and pauses.
- **Multi-Audio Track Selector:** Automatically selects the container's default audio track and lets you switch tracks when multiple audio streams are detected.
- **Subtitles (CC):**
  - Loads sidecar `.srt`, `.vtt`, `.ass`, and `.ssa` files from the torrent at high priority.
  - Extracts embedded text subtitles via FFmpeg once the selected video finishes downloading (and flags image-based tracks such as PGS, VobSub/DVDSub, DVBSub, and XSub as unsupported).
  - Supports uploading local `.srt`, `.vtt`, `.ass`, or `.ssa` files (up to 2 MB) with automatic UTF-8, UTF-16 LE/BE, and Windows-1252 / Latin-1 decoding.
  - Includes text size, background style, and timing offset controls inside the player.
- **Persistent Library & Downloads:** Tracks playback history, resume positions, active downloads, and cache usage across restarts on desktop.
- **Privacy-First:** Runs locally on your machine with no telemetry, analytics, or external accounts.

---

## Prerequisites

1. **Node.js (LTS)** — Node 20 or newer is recommended (includes `npm`).
2. **FFmpeg & FFprobe** *(recommended / required for non-MP4 playback, audio switching on native files, and embedded subtitles)*:
   - **Windows (winget):**
     ```powershell
     winget install Gyan.FFmpeg
     ```
   - **Windows (Chocolatey):**
     ```powershell
     choco install ffmpeg
     ```
   - **macOS (Homebrew):**
     ```bash
     brew install ffmpeg
     ```
   - **Linux (Ubuntu / Debian):**
     ```bash
     sudo apt update && sudo apt install ffmpeg
     ```
   - **Linux (Fedora):**
     ```bash
     sudo dnf install ffmpeg
     ```
   - **Linux (Arch):**
     ```bash
     sudo pacman -S ffmpeg
     ```

   Verify both binaries are available on your `PATH` (restart your terminal after installing):
   ```bash
   ffmpeg -version
   ffprobe -version
   ```

---

## Quick Start (Run as a Desktop App)

1. **Install project dependencies:**
   ```bash
   npm install
   ```

2. **Install Electron and the packager** *(not bundled in `package.json` by default)*:
   ```bash
   npm install --save-dev electron electron-builder
   ```

3. **Build the UI and Electron bundles:**
   ```bash
   npm run build
   npm run build:electron
   ```

4. **Launch JustStreamIt:**
   ```bash
   npx electron .
   ```

---

## Building Standalone Installers

Installers are written to the `release/` folder.

- **Windows (NSIS installer & portable `.exe`, x64):**
  ```bash
  npm run dist:win
  ```
  - Produces both a standard installer (lets you choose the install directory and creates Desktop and Start Menu shortcuts) and a portable executable.
  - Artifacts use the pattern `JustStreamIt-Setup-<version>.<ext>` as configured in `electron-builder.yml`.

- **macOS (`.dmg`):**
  ```bash
  npm run build && npm run build:electron && npx electron-builder --mac
  ```

- **Linux (`.AppImage`):**
  ```bash
  npm run build && npm run build:electron && npx electron-builder --linux
  ```

> **Note:** `package.json` currently sets `"version": "0.0.0"`, so generated installer filenames will include `0.0.0` unless you bump the version field before packaging. Local builds are unsigned, so Windows SmartScreen or macOS Gatekeeper may show an unrecognized-app prompt on first launch.

---

## Running in Browser Mode (Optional)

You can also run the app as a local web server without Electron:

- **Development mode:**
  ```bash
  npm run dev
  ```
- **Production mode:**
  ```bash
  npm run build
  npm start
  ```

Then open `http://localhost:3000` in your browser.

---

## How to Use JustStreamIt

### Adding a Video
- Paste a `magnet:?xt=urn:btih:...` link or import a `.torrent` file (up to 5 MB).
- BitTorrent v2-only (`urn:btmh:`) magnet links are not currently supported.
- For multi-file torrents, a file picker lets you choose which video to play (by default, the largest video file is selected).

### Playback & Seeking
- **Direct mode** (`.mp4`, `.m4v`, `.webm`, `.ogv` with browser-compatible codecs, including 5.1/7.1 AAC) plays natively and supports instant seeking anywhere.
- **Remux / Transcode HLS modes** buffer sequentially while downloading:
  - You can seek instantly within buffered HLS segments.
  - Once the selected video file reaches **100%**, server-side seeking (`-ss`) lets you jump to any timestamp smoothly.
  - On incomplete live streams, clicking far ahead of downloaded data shows a notice rather than restarting the player.
- Click the **speed** control in the player bar to adjust playback speed.

### Switching Audio Tracks
- When a media file contains more than one audio track, an audio track selector appears below the player (inside the piece map card).
- The player selects the container's default track automatically and preserves your play/pause state when you switch tracks.

### Using Subtitles (CC)
Click the **CC** button in the bottom player bar to open the subtitle popover:

- **Subtitles tab:**
  - **Torrent sidecar files:** Any `.srt`, `.vtt`, `.ass`, or `.ssa` file inside the torrent is listed automatically and fetched at high priority when selected.
  - **Embedded tracks:** Text tracks embedded in the video container become selectable once the selected video file finishes downloading (labeled `After download (X%)` while downloading; the app automatically re-probes when the download completes).
  - **Image-based tracks:** Formats like PGS, VobSub/DVDSub, DVBSub, and XSub cannot be rendered as text and appear disabled with an `Image-based · unsupported` label.
  - **Upload Subtitle File…:** Load a local `.srt`, `.vtt`, `.ass`, or `.ssa` file (up to 2 MB) directly from your computer.
- **Style & Sync tab:**
  - **Text Size:** `Small`, `Medium`, or `Large` (saved in Settings).
  - **Background:** `Soft box`, `Solid`, or `Shadow` (saved in Settings).
  - **Timing Offset:** Adjust in `-0.5s` / `+0.5s` steps or reset (`+` displays subtitles sooner, `-` delays them). Offset resets for each new video.

Subtitles render inside the player container as safe plain text, so they scale cleanly in fullscreen and shift upward when player controls are visible.

### Library, Downloads & Settings
- **Library:** Keeps your watched items and resume positions so you can continue where you left off.
- **Downloads:** Monitor active peer counts, speeds, and progress, and pause or resume downloads.
- **Settings:** Configure your download folder, cache limit (default `2048 MB`), download/upload speed caps, max connections, buffer threshold (`6 MB` default), auto-play, auto-resume, keep files after streaming, transcoding toggle, subtitle size, subtitle background, and theme. You can also clear cached stream files here.

---

## Keyboard Shortcuts

| Key | Action |
| --- | --- |
| `Space` or `K` | Play / Pause |
| `F` | Toggle fullscreen |
| `M` | Mute / Unmute |
| `C` | Toggle subtitles on / off |
| `←` / `→` | Seek back / forward 10 seconds |
| `↑` / `↓` | Volume up / down 10% |
| `Esc` | Close open CC or speed menu |

---

## Where Your Data Is Stored

### Desktop App (Electron)
Settings (`settings.json`) and library/resume history (`library.json`) are saved inside your OS application data directory:

- **Windows:** `%APPDATA%\JustStreamIt`
- **macOS:** `~/Library/Application Support/JustStreamIt`
- **Linux:** `~/.config/JustStreamIt`

Downloaded video files are stored in the folder configured under **Settings** (defaulting to the app's storage folder). Temporary HLS segments are stored in `.hls-cache` and cleaned up automatically when sessions close.

### Browser Mode (`npm run dev` / `npm start`)
- Settings & library data: `.streamio-data/` in the project folder
- Downloaded/cached media: `.streamio-storage/` in the project folder

*(If you run the app in an ephemeral cloud/container preview, those directories reset whenever the container restarts.)*

---

## Troubleshooting

- **Stuck on loading metadata / 0 peers:**
  - Verify the torrent is active and has seeders.
  - Check that your firewall or VPN allows outbound peer-to-peer connections.
  - Make sure you pasted a `btih` magnet link (v2-only `urn:btmh:` links are not supported).
- **Audio plays with no video, or MKV/AVI/HEVC won't start:**
  - Confirm both `ffmpeg` and `ffprobe` are installed and accessible on your `PATH`.
  - Confirm **Enable Transcoding** is turned on in **Settings**.
  - On Windows, restart JustStreamIt (or sign out and back in) after installing FFmpeg so it picks up the updated `PATH`.
- **Embedded subtitles are disabled:**
  - Embedded text subtitles can only be extracted after the selected video finishes downloading to 100%.
  - Tracks marked `Image-based · unsupported` (PGS, VobSub/DVDSub, DVBSub, XSub) are bitmap images; upload a text `.srt`/`.vtt`/`.ass` subtitle instead.
- **Torrent subtitle takes a while to appear:**
  - It downloads over BitTorrent alongside the video. If peers are slow or don't seed the subtitle file quickly, you can upload a local `.srt`, `.vtt`, or `.ass` file via the **CC** menu.
- **Subtitles appear slightly early or late:**
  - Open **CC → Style & Sync** and adjust the **Timing Offset** (`+` shows captions sooner, `-` delays them).
- **Low disk space or stale stream files:**
  - Clear temporary cache files from **Settings**, or lower the cache limit.
- **Windows SmartScreen warning on a locally built installer:**
  - Because local builds are not code-signed, click **More info → Run anyway** if you built the installer yourself.

---

## Available Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start the local web dev server on port `3000` |
| `npm start` | Start the local server in production mode |
| `npm run build` | Build the React frontend into `dist/` |
| `npm run build:electron` | Bundle Electron main (`dist-electron/main/main.js`) and preload (`dist-electron/preload/preload.cjs`) |
| `npm run dist:win` | Build and package Windows NSIS & portable executables into `release/` |
| `npm run preview` | Preview the built frontend with Vite |
| `npm run lint` | Run TypeScript type checking (`tsc --noEmit`) |
| `npm run clean` | Delete `dist/`, `dist-electron/`, and `release/` |

---

## Architecture Overview

```text
src/
├── main/           # Electron main process, IPC handlers, OS userData storage
├── preload/        # Secure Electron preload bridge (contextIsolation)
├── renderer/       # React 19 UI, views (Library, Downloads, Streaming, Settings)
├── player/         # VideoPlayer (HLS.js + native), SubtitleMenu, controls
├── torrent/        # WebTorrent engine, sequential piece selection, sidecar subtitles
├── streaming/      # Express stream server, MediaPipeline (FFmpeg), HlsSessionManager
├── library/        # Persistent library & resume store (library.json)
├── settings/       # Persistent settings store (settings.json)
└── shared/         # Shared types, validators, subtitle decoding & parser
```

---

## Security & Privacy

- Electron runs with `contextIsolation: true`, `nodeIntegration: false`, and `sandbox: true`.
- FFmpeg/FFprobe processes are spawned directly without a shell (`shell: false`).
- Subtitle files are capped at 2 MB and rendered as plain text (HTML/script tags stripped).
- No tracking, analytics, or external cloud storage is used—all data stays on your machine.
