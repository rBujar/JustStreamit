// src/main/main.ts
import { app, BrowserWindow, dialog, ipcMain, session, shell } from "electron";
import fs5 from "node:fs";
import path6 from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";

// src/core/StreamioCore.ts
import { EventEmitter as EventEmitter2 } from "node:events";
import path5 from "node:path";
import os from "node:os";

// src/settings/SettingsStore.ts
import fs from "node:fs";
import path from "node:path";
var SettingsStore = class {
  constructor(dataDir, defaultDownloadPath) {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.mkdirSync(defaultDownloadPath, { recursive: true });
    this.defaultDownloadPath = path.resolve(defaultDownloadPath);
    this.filePath = path.join(dataDir, "settings.json");
    this.settings = this.load();
  }
  getDefaults() {
    return {
      downloadPath: this.defaultDownloadPath,
      cacheLimitMB: 2048,
      maxDownloadSpeedKBps: 0,
      // 0 = unlimited
      maxUploadSpeedKBps: 512,
      maxConnections: 55,
      bufferThresholdMB: 6,
      autoPlayWhenReady: true,
      autoResumePlayback: true,
      keepFilesAfterStream: false,
      enableTranscoding: true,
      subtitleSize: "medium",
      subtitleBackground: "translucent",
      theme: "dark"
    };
  }
  load() {
    const defaults = this.getDefaults();
    try {
      if (!fs.existsSync(this.filePath)) {
        this.persist(defaults);
        return defaults;
      }
      const raw = JSON.parse(fs.readFileSync(this.filePath, "utf8"));
      return this.sanitize(raw, defaults);
    } catch {
      return defaults;
    }
  }
  sanitize(partial, base) {
    const next = { ...base };
    if (typeof partial.downloadPath === "string") {
      const cleaned = partial.downloadPath.replace(/\u0000/g, "").trim();
      if (cleaned.length > 0 && path.isAbsolute(cleaned)) {
        try {
          fs.mkdirSync(cleaned, { recursive: true });
          next.downloadPath = path.resolve(cleaned);
        } catch {
        }
      }
    }
    if (typeof partial.cacheLimitMB === "number" && Number.isFinite(partial.cacheLimitMB)) {
      next.cacheLimitMB = Math.round(Math.max(256, Math.min(102400, partial.cacheLimitMB)));
    }
    if (typeof partial.maxDownloadSpeedKBps === "number" && Number.isFinite(partial.maxDownloadSpeedKBps)) {
      next.maxDownloadSpeedKBps = Math.round(Math.max(0, Math.min(5e5, partial.maxDownloadSpeedKBps)));
    }
    if (typeof partial.maxUploadSpeedKBps === "number" && Number.isFinite(partial.maxUploadSpeedKBps)) {
      next.maxUploadSpeedKBps = Math.round(Math.max(0, Math.min(5e5, partial.maxUploadSpeedKBps)));
    }
    if (typeof partial.maxConnections === "number" && Number.isFinite(partial.maxConnections)) {
      next.maxConnections = Math.round(Math.max(10, Math.min(300, partial.maxConnections)));
    }
    if (typeof partial.bufferThresholdMB === "number" && Number.isFinite(partial.bufferThresholdMB)) {
      next.bufferThresholdMB = Math.round(Math.max(1, Math.min(128, partial.bufferThresholdMB)));
    }
    if (typeof partial.autoPlayWhenReady === "boolean") next.autoPlayWhenReady = partial.autoPlayWhenReady;
    if (typeof partial.autoResumePlayback === "boolean") next.autoResumePlayback = partial.autoResumePlayback;
    if (typeof partial.keepFilesAfterStream === "boolean") next.keepFilesAfterStream = partial.keepFilesAfterStream;
    if (typeof partial.enableTranscoding === "boolean") next.enableTranscoding = partial.enableTranscoding;
    if (partial.subtitleSize === "small" || partial.subtitleSize === "medium" || partial.subtitleSize === "large") {
      next.subtitleSize = partial.subtitleSize;
    }
    if (partial.subtitleBackground === "translucent" || partial.subtitleBackground === "solid" || partial.subtitleBackground === "shadow") {
      next.subtitleBackground = partial.subtitleBackground;
    }
    if (partial.theme === "dark" || partial.theme === "light") next.theme = partial.theme;
    return next;
  }
  persist(data) {
    const tmpPath = `${this.filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), "utf8");
    fs.renameSync(tmpPath, this.filePath);
  }
  getAll() {
    return { ...this.settings };
  }
  update(partial) {
    this.settings = this.sanitize(partial, this.settings);
    this.persist(this.settings);
    return this.getAll();
  }
};

// src/library/LibraryStore.ts
import fs2 from "node:fs";
import path2 from "node:path";

// src/shared/validators.ts
var VIDEO_EXTENSIONS = /* @__PURE__ */ new Set([
  ".mp4",
  ".m4v",
  ".webm",
  ".ogv",
  ".ogg",
  ".mkv",
  ".avi",
  ".mov",
  ".wmv",
  ".flv",
  ".ts",
  ".m2ts",
  ".mpg",
  ".mpeg",
  ".3gp"
]);
var SUBTITLE_EXTENSIONS = /* @__PURE__ */ new Set([".srt", ".vtt", ".ass", ".ssa"]);
var NATIVE_VIDEO_EXTENSIONS = /* @__PURE__ */ new Set([".mp4", ".m4v", ".webm", ".ogv", ".ogg"]);
var REMUX_OR_TRANSCODE_EXTENSIONS = /* @__PURE__ */ new Set([".mkv", ".mov", ".avi", ".wmv", ".flv", ".ts", ".m2ts", ".mpg", ".mpeg", ".3gp"]);
var MIME_BY_EXT = {
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".webm": "video/webm",
  ".ogv": "video/ogg",
  ".ogg": "video/ogg",
  ".mkv": "video/x-matroska",
  ".avi": "video/x-msvideo",
  ".mov": "video/quicktime",
  ".wmv": "video/x-ms-wmv",
  ".flv": "video/x-flv",
  ".ts": "video/mp2t",
  ".m2ts": "video/mp2t",
  ".mpg": "video/mpeg",
  ".mpeg": "video/mpeg",
  ".3gp": "video/3gpp"
};
var INFO_HASH_REGEX = /^[a-fA-F0-9]{40}$|^[a-zA-Z2-7]{32}$/;
var HEX_INFO_HASH_REGEX = /^[a-fA-F0-9]{40}$/;
function getFileExtension(filename) {
  const clean = filename.split(/[?#]/)[0] ?? "";
  const dotIdx = clean.lastIndexOf(".");
  if (dotIdx === -1 || dotIdx === clean.length - 1) return "";
  return clean.slice(dotIdx).toLowerCase();
}
function isVideoFilename(filename) {
  return VIDEO_EXTENSIONS.has(getFileExtension(filename));
}
function isSubtitleFilename(filename) {
  return SUBTITLE_EXTENSIONS.has(getFileExtension(filename));
}
function getVideoMimeType(filename) {
  const ext = getFileExtension(filename);
  return MIME_BY_EXT[ext] ?? "application/octet-stream";
}
function getPlaybackCompatibility(filename) {
  const ext = getFileExtension(filename);
  if (!VIDEO_EXTENSIONS.has(ext)) return "unsupported";
  if (NATIVE_VIDEO_EXTENSIONS.has(ext)) return "native";
  if (ext === ".mkv" || ext === ".mov") return "remux";
  if (REMUX_OR_TRANSCODE_EXTENSIONS.has(ext)) return "transcode";
  return "unsupported";
}
function validateMagnetURI(raw) {
  if (typeof raw !== "string") {
    return { valid: false, error: "Please enter a valid BitTorrent magnet link." };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { valid: false, error: 'Paste a magnet link starting with "magnet:?xt=urn:btih:" to start streaming.' };
  }
  if (trimmed.length > 16384) {
    return { valid: false, error: "This magnet link is unusually long and cannot be processed." };
  }
  if (!trimmed.toLowerCase().startsWith("magnet:?")) {
    if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
      return {
        valid: false,
        error: "Direct web URLs are not supported. Paste a BitTorrent magnet link or import a .torrent file instead."
      };
    }
    if (trimmed.toLowerCase().endsWith(".torrent")) {
      return {
        valid: false,
        error: "Use the Import .torrent button to load local torrent files from your computer."
      };
    }
    return {
      valid: false,
      error: 'Invalid magnet link format. Magnet links must begin with "magnet:?".'
    };
  }
  const queryString = trimmed.slice("magnet:?".length);
  const params = new URLSearchParams(queryString);
  const xtValues = params.getAll("xt");
  const btih = xtValues.find((v) => v.toLowerCase().startsWith("urn:btih:"));
  const btmh = xtValues.find((v) => v.toLowerCase().startsWith("urn:btmh:"));
  if (!btih && !btmh) {
    return {
      valid: false,
      error: "This magnet link is missing a BitTorrent info hash (xt=urn:btih:...)."
    };
  }
  if (btih) {
    const hash = btih.slice("urn:btih:".length).trim();
    if (!INFO_HASH_REGEX.test(hash)) {
      return {
        valid: false,
        error: "The info hash in this magnet link is invalid. It should be 40 hex characters or 32 base32 characters."
      };
    }
    const displayName = params.get("dn") ?? void 0;
    return {
      valid: true,
      normalizedMagnet: trimmed,
      infoHash: HEX_INFO_HASH_REGEX.test(hash) ? hash.toLowerCase() : hash.toUpperCase(),
      displayName
    };
  }
  return {
    valid: false,
    error: "BitTorrent v2-only magnet links (urn:btmh:) are not yet supported. Use a magnet link with urn:btih: or import the .torrent file."
  };
}
function isValidInfoHash(hash) {
  return typeof hash === "string" && INFO_HASH_REGEX.test(hash.trim());
}
function isValidFileIndex(value) {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value < 1e5;
}
function sanitizeDisplayName(name) {
  return name.replace(/[\u0000-\u001F\u007F]/g, "").trim() || "Untitled Torrent";
}
function isSafeHttpUrl(raw) {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}
var MAX_TORRENT_FILE_BYTES = 5 * 1024 * 1024;

// src/library/LibraryStore.ts
var LibraryStore = class {
  constructor(dataDir) {
    this.entries = [];
    fs2.mkdirSync(dataDir, { recursive: true });
    this.filePath = path2.join(dataDir, "library.json");
    this.entries = this.load();
  }
  load() {
    try {
      if (!fs2.existsSync(this.filePath)) return [];
      const parsed = JSON.parse(fs2.readFileSync(this.filePath, "utf8"));
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(
        (item) => item && typeof item.infoHash === "string" && typeof item.fileName === "string" && typeof item.fileIndex === "number"
      );
    } catch {
      return [];
    }
  }
  persist() {
    const tmpPath = `${this.filePath}.tmp`;
    fs2.writeFileSync(tmpPath, JSON.stringify(this.entries, null, 2), "utf8");
    fs2.renameSync(tmpPath, this.filePath);
  }
  getAll() {
    return [...this.entries].sort(
      (a, b) => (b.lastPlayedAt ?? b.addedAt) - (a.lastPlayedAt ?? a.addedAt)
    );
  }
  upsertTorrentEntry(input) {
    const normalizedHash = input.infoHash.toLowerCase();
    const existingIdx = this.entries.findIndex(
      (e) => e.infoHash.toLowerCase() === normalizedHash && e.fileIndex === input.fileIndex
    );
    if (existingIdx !== -1) {
      const existing = this.entries[existingIdx];
      const updated = {
        ...existing,
        name: sanitizeDisplayName(input.name),
        fileName: sanitizeDisplayName(input.fileName),
        fileSize: input.fileSize > 0 ? input.fileSize : existing.fileSize,
        magnetURI: input.magnetURI || existing.magnetURI,
        isTemporaryCache: input.isTemporaryCache
      };
      this.entries[existingIdx] = updated;
      this.persist();
      return { ...updated };
    }
    const created = {
      infoHash: normalizedHash,
      name: sanitizeDisplayName(input.name),
      fileName: sanitizeDisplayName(input.fileName),
      fileIndex: input.fileIndex,
      fileSize: Math.max(0, input.fileSize),
      magnetURI: input.magnetURI,
      addedAt: Date.now(),
      lastPlayedAt: null,
      playbackPosition: 0,
      duration: 0,
      extension: getFileExtension(input.fileName),
      isTemporaryCache: input.isTemporaryCache
    };
    this.entries.unshift(created);
    if (this.entries.length > 200) {
      this.entries = this.entries.slice(0, 200);
    }
    this.persist();
    return { ...created };
  }
  updateProgress(req) {
    const normalizedHash = req.infoHash.toLowerCase();
    const existingIdx = this.entries.findIndex(
      (e) => e.infoHash.toLowerCase() === normalizedHash && e.fileIndex === req.fileIndex
    );
    const safePos = Number.isFinite(req.playbackPosition) ? Math.max(0, req.playbackPosition) : 0;
    const safeDur = Number.isFinite(req.duration) ? Math.max(0, req.duration) : 0;
    if (existingIdx !== -1) {
      const existing = this.entries[existingIdx];
      const updated = {
        ...existing,
        playbackPosition: safePos,
        duration: safeDur > 0 ? safeDur : existing.duration,
        lastPlayedAt: Date.now()
      };
      this.entries[existingIdx] = updated;
      this.persist();
      return { ...updated };
    }
    const created = {
      infoHash: normalizedHash,
      name: sanitizeDisplayName(req.fileName),
      fileName: sanitizeDisplayName(req.fileName),
      fileIndex: req.fileIndex,
      fileSize: 0,
      magnetURI: "",
      addedAt: Date.now(),
      lastPlayedAt: Date.now(),
      playbackPosition: safePos,
      duration: safeDur,
      extension: getFileExtension(req.fileName),
      isTemporaryCache: true
    };
    this.entries.unshift(created);
    this.persist();
    return { ...created };
  }
  remove(infoHash, fileIndex) {
    const normalizedHash = infoHash.toLowerCase();
    const prevLength = this.entries.length;
    this.entries = this.entries.filter((e) => {
      if (e.infoHash.toLowerCase() !== normalizedHash) return true;
      if (fileIndex === void 0) return false;
      return e.fileIndex !== fileIndex;
    });
    if (this.entries.length !== prevLength) {
      this.persist();
      return true;
    }
    return false;
  }
  findEntry(infoHash, fileIndex) {
    const normalizedHash = infoHash.toLowerCase();
    const found = this.entries.find(
      (e) => e.infoHash.toLowerCase() === normalizedHash && e.fileIndex === fileIndex
    );
    return found ? { ...found } : null;
  }
};

// src/streaming/MediaPipeline.ts
import { execFile, spawn } from "node:child_process";

// src/shared/subtitles.ts
var MAX_SUBTITLE_FILE_BYTES = 2 * 1024 * 1024;
var IMAGE_SUBTITLE_CODECS = /* @__PURE__ */ new Set([
  "hdmv_pgs_subtitle",
  "dvd_subtitle",
  "dvb_subtitle",
  "dvb_teletext",
  "xsub",
  "pgssub",
  "vobsub",
  "pgs",
  "dvdsub",
  "dvbsub"
]);
function isImageSubtitleCodec(codec) {
  if (!codec) return false;
  const lower = codec.toLowerCase().trim();
  return IMAGE_SUBTITLE_CODECS.has(lower) || lower.includes("pgs") || lower.includes("dvd_sub") || lower.includes("dvb_sub");
}
function stripBomAndNormalizeNewlines(raw) {
  return raw.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}
function decodeSubtitleBytes(bytes) {
  if (bytes.length >= 2) {
    if (bytes[0] === 255 && bytes[1] === 254) {
      return new TextDecoder("utf-16le").decode(bytes.subarray(2));
    }
    if (bytes[0] === 254 && bytes[1] === 255) {
      return new TextDecoder("utf-16be").decode(bytes.subarray(2));
    }
  }
  const sliced = bytes.length >= 3 && bytes[0] === 239 && bytes[1] === 187 && bytes[2] === 191 ? bytes.subarray(3) : bytes;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(sliced);
  } catch {
    try {
      return new TextDecoder("windows-1252").decode(sliced);
    } catch {
      return new TextDecoder("latin1").decode(sliced);
    }
  }
}
function decodeBasicEntities(text) {
  return text.replace(/&nbsp;/gi, " ").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">").replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'").replace(/&amp;/gi, "&");
}
function sanitizeCueText(raw) {
  return decodeBasicEntities(
    raw.replace(/\{[^}]*\}/g, "").replace(/\\[Nn]/g, "\n").replace(/\\h/g, " ").replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, "").replace(/<\/?[a-zA-Z][^>]*>/g, "")
  ).split("\n").map((line) => line.replace(/[ \t]+/g, " ").trim()).filter((line) => line.length > 0).join("\n").trim();
}
function parseTimestampSec(raw) {
  const cleaned = raw.trim().replace(",", ".");
  const match = /^(?:(\d+):)?(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?$/.exec(cleaned);
  if (!match) return null;
  const hours = match[1] ? Number.parseInt(match[1], 10) : 0;
  const minutes = Number.parseInt(match[2], 10);
  const seconds = Number.parseInt(match[3], 10);
  const msRaw = match[4] ?? "0";
  const ms = Number.parseInt(msRaw.padEnd(3, "0").slice(0, 3), 10);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes) || !Number.isFinite(seconds) || !Number.isFinite(ms)) {
    return null;
  }
  return hours * 3600 + minutes * 60 + seconds + ms / 1e3;
}
function formatVttTimestamp(seconds) {
  const totalMs = Math.max(0, Math.round(seconds * 1e3));
  const h = Math.floor(totalMs / 36e5);
  const m = Math.floor(totalMs % 36e5 / 6e4);
  const s = Math.floor(totalMs % 6e4 / 1e3);
  const ms = totalMs % 1e3;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(ms).padStart(3, "0")}`;
}
function parseAssToCues(text) {
  const lines = text.split("\n");
  let inEvents = false;
  let startIdx = 1;
  let endIdx = 2;
  let textIdx = 9;
  let maxCols = 10;
  const cues = [];
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (/^\[events\]$/i.test(line)) {
      inEvents = true;
      continue;
    }
    if (inEvents && /^\[.*\]$/.test(line)) {
      break;
    }
    if (!inEvents) continue;
    if (/^format:/i.test(line)) {
      const cols = line.slice(7).split(",").map((c) => c.trim().toLowerCase());
      const s = cols.indexOf("start");
      const e = cols.indexOf("end");
      const t = cols.indexOf("text");
      if (s !== -1) startIdx = s;
      if (e !== -1) endIdx = e;
      if (t !== -1) textIdx = t;
      maxCols = cols.length;
      continue;
    }
    if (/^dialogue:/i.test(line)) {
      const payload = line.slice(9).trim();
      const parts = [];
      let cursor = 0;
      for (let i = 0; i < Math.min(textIdx, maxCols - 1); i++) {
        const comma = payload.indexOf(",", cursor);
        if (comma === -1) break;
        parts.push(payload.slice(cursor, comma).trim());
        cursor = comma + 1;
      }
      parts.push(payload.slice(cursor));
      const startSec = parseTimestampSec(parts[startIdx] ?? "");
      const endSec = parseTimestampSec(parts[endIdx] ?? "");
      const cueText = sanitizeCueText(parts[textIdx] ?? "");
      if (startSec !== null && endSec !== null && endSec > startSec && cueText) {
        cues.push({ startSec, endSec, text: cueText });
      }
    }
  }
  cues.sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec);
  return cues;
}
var TIMING_ARROW_REGEX = /^\s*(?:(?:\d+:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?)\s*-->\s*(?:(?:\d+:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?)/;
function parseVttOrSrtToCues(text) {
  const lines = text.split("\n");
  const cues = [];
  let i = 0;
  while (i < lines.length) {
    const line = (lines[i] ?? "").trim();
    if (/^(?:WEBVTT|NOTE|STYLE|REGION)(?:\s|$)/.test(line)) {
      i++;
      while (i < lines.length && (lines[i] ?? "").trim() !== "") {
        i++;
      }
      continue;
    }
    if (!TIMING_ARROW_REGEX.test(line)) {
      i++;
      continue;
    }
    const arrowParts = line.split("-->");
    const startSec = parseTimestampSec(arrowParts[0] ?? "");
    const endToken = (arrowParts[1] ?? "").trim().split(/\s+/)[0] ?? "";
    const endSec = parseTimestampSec(endToken);
    i++;
    const textLines = [];
    while (i < lines.length) {
      const current = (lines[i] ?? "").trim();
      if (current === "") {
        i++;
        break;
      }
      if (TIMING_ARROW_REGEX.test(current)) {
        break;
      }
      if (/^\d+$/.test(current) && i + 1 < lines.length && TIMING_ARROW_REGEX.test((lines[i + 1] ?? "").trim())) {
        i++;
        break;
      }
      textLines.push(lines[i]);
      i++;
    }
    if (startSec === null || endSec === null || endSec <= startSec) continue;
    const body = sanitizeCueText(textLines.join("\n"));
    if (!body) continue;
    cues.push({ startSec, endSec, text: body });
  }
  cues.sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec);
  return cues;
}
function parseSubtitleCues(raw, extOrFormat) {
  if (typeof raw !== "string" || !raw.trim()) return [];
  const normalized = stripBomAndNormalizeNewlines(raw);
  const fmt = (extOrFormat ?? "").toLowerCase().replace(/^\./, "").trim();
  if (fmt === "ass" || fmt === "ssa" || !fmt && /^\[script info\]/im.test(normalized) && /^dialogue:/im.test(normalized)) {
    return parseAssToCues(normalized);
  }
  return parseVttOrSrtToCues(normalized);
}
function normalizeToWebVtt(raw, extOrFormat) {
  const cues = parseSubtitleCues(raw, extOrFormat);
  if (cues.length === 0) return "WEBVTT\n";
  const body = cues.map((cue) => `${formatVttTimestamp(cue.startSec)} --> ${formatVttTimestamp(cue.endSec)}
${cue.text}`).join("\n\n");
  return `WEBVTT

${body}
`;
}

// src/streaming/MediaPipeline.ts
function buildHlsArgs(source, options) {
  const safeAudioIdx = Number.isInteger(options.audioStreamIndex) && options.audioStreamIndex >= 0 && options.audioStreamIndex < 64 ? options.audioStreamIndex : 0;
  const args = ["-hide_banner", "-loglevel", "warning"];
  if (source.kind === "file") {
    if (options.startTimeSec > 0 && Number.isFinite(options.startTimeSec)) {
      args.push("-ss", options.startTimeSec.toFixed(2));
    }
    args.push("-fflags", "+discardcorrupt", "-i", source.filePath);
  } else {
    args.push(
      "-fflags",
      "+discardcorrupt",
      "-probesize",
      "6000000",
      "-analyzeduration",
      "4000000",
      "-i",
      "pipe:0"
    );
  }
  args.push("-map", "0:V:0?", "-map", `0:a:${safeAudioIdx}?`, "-sn", "-dn");
  if (options.copyVideo) {
    args.push("-c:v", "copy");
  } else {
    args.push(
      "-c:v",
      "libx264",
      "-preset",
      "superfast",
      "-crf",
      "23",
      "-maxrate",
      "6M",
      "-bufsize",
      "12M",
      "-profile:v",
      "main",
      "-level",
      "4.1",
      "-pix_fmt",
      "yuv420p",
      "-vf",
      "scale='min(1920,iw)':-2",
      "-g",
      "48",
      "-keyint_min",
      "48",
      "-sc_threshold",
      "0",
      "-force_key_frames",
      "expr:gte(t,n_forced*2)"
    );
  }
  args.push(
    "-c:a",
    "aac",
    "-b:a",
    "192k",
    "-ar",
    "48000",
    "-ac",
    "2",
    "-af",
    "aresample=async=1:first_pts=0",
    "-f",
    "hls",
    "-hls_time",
    "2",
    "-hls_list_size",
    "0",
    "-hls_playlist_type",
    "event",
    "-hls_segment_type",
    "mpegts",
    "-hls_flags",
    "temp_file",
    "-hls_segment_filename",
    options.segmentPattern,
    options.playlistPath
  );
  return args;
}
var BROWSER_DIRECT_VIDEO_CODECS = /* @__PURE__ */ new Set(["h264", "avc1", "vp8", "vp9", "av1", "theora"]);
var BROWSER_REMUX_VIDEO_CODECS = /* @__PURE__ */ new Set(["h264", "avc1"]);
var BROWSER_SAFE_PIXEL_FORMATS = /* @__PURE__ */ new Set(["yuv420p", "yuvj420p", "nv12"]);
var BROWSER_SAFE_AUDIO_CODECS = /* @__PURE__ */ new Set(["aac", "mp3", "opus", "vorbis", "flac"]);
function isTenBitOrUnsupportedProfile(profile, pixFmt) {
  const p = (profile ?? "").toLowerCase();
  const f = (pixFmt ?? "").toLowerCase();
  if (p.includes("10") || p.includes("12") || p.includes("4:2:2") || p.includes("4:4:4")) {
    return true;
  }
  if (f && !BROWSER_SAFE_PIXEL_FORMATS.has(f)) {
    return true;
  }
  return false;
}
var MediaPipeline = class {
  constructor() {
    this.capabilities = {
      ffmpegAvailable: false,
      ffprobeAvailable: false,
      ffmpegVersion: null
    };
    this.probed = false;
  }
  async detectCapabilities() {
    if (this.probed) return { ...this.capabilities };
    const checkBinary = (bin, args) => new Promise((resolve) => {
      execFile(bin, args, { timeout: 4e3, shell: false }, (err, stdout) => {
        if (err) return resolve(null);
        resolve(stdout?.toString().split("\n")[0]?.trim() || "available");
      });
    });
    const [ffmpegVer, ffprobeVer] = await Promise.all([
      checkBinary("ffmpeg", ["-version"]),
      checkBinary("ffprobe", ["-version"])
    ]);
    this.capabilities = {
      ffmpegAvailable: Boolean(ffmpegVer),
      ffprobeAvailable: Boolean(ffprobeVer),
      ffmpegVersion: ffmpegVer ? ffmpegVer.replace(/^ffmpeg version\s+/i, "").split(" ")[0] ?? ffmpegVer : null
    };
    this.probed = true;
    return { ...this.capabilities };
  }
  getCapabilitiesSync() {
    return { ...this.capabilities };
  }
  /**
   * Probes media metadata from a local loopback HTTP URL or verified local file path.
   * Detects HEVC/H.265, 10-bit H.264, MPEG-4/Xvid, and unsupported audio codecs that
   * otherwise cause audio-only playback with a black video frame in Chromium/Electron.
   */
  async probeSource(target, filename, isLocalFile = false) {
    const caps = await this.detectCapabilities();
    const ext = getFileExtension(filename).replace(/^\./, "") || null;
    const compat = getPlaybackCompatibility(filename);
    const fallback = {
      container: ext,
      videoCodec: null,
      audioCodec: null,
      pixelFormat: null,
      videoProfile: null,
      duration: null,
      width: null,
      height: null,
      bitrate: null,
      needsTranscode: compat !== "native",
      canDirectPlay: compat === "native",
      canRemuxVideo: false,
      recommendedMode: compat === "native" ? "direct" : caps.ffmpegAvailable ? "transcode" : "direct",
      reason: compat === "native" ? null : `Container .${ext ?? "video"} requires compatibility streaming.`,
      ffmpegAvailable: caps.ffmpegAvailable
    };
    if (!caps.ffprobeAvailable) return fallback;
    if (!isLocalFile) {
      try {
        const parsed = new URL(target);
        if (parsed.hostname !== "127.0.0.1" && parsed.hostname !== "localhost") {
          return fallback;
        }
      } catch {
        return fallback;
      }
    }
    return new Promise((resolve) => {
      const args = [
        "-v",
        "error",
        "-print_format",
        "json",
        "-show_format",
        "-show_streams",
        "-probesize",
        "6000000",
        "-analyzeduration",
        "4000000",
        target
      ];
      execFile("ffprobe", args, { timeout: 12e3, shell: false, maxBuffer: 2 * 1024 * 1024 }, (err, stdout) => {
        if (err || !stdout) return resolve(fallback);
        try {
          const data = JSON.parse(stdout);
          const videoStream = data.streams?.find(
            (s) => s.codec_type === "video" && !s.disposition?.attached_pic
          );
          const audioStreams = data.streams?.filter((s) => s.codec_type === "audio") ?? [];
          const defaultAudioIdx = audioStreams.findIndex((s) => Boolean(s.disposition?.default));
          const audioStreamIndex = defaultAudioIdx >= 0 ? defaultAudioIdx : 0;
          const audioStream = audioStreams[audioStreamIndex];
          const audioTracks = audioStreams.map((s, idx) => ({
            index: idx,
            language: s.tags?.language ?? null,
            title: s.tags?.title ?? null,
            codec: s.codec_name?.toLowerCase() ?? null,
            channels: typeof s.channels === "number" ? s.channels : null,
            isDefault: idx === audioStreamIndex
          }));
          const subtitleStreams = data.streams?.filter((s) => s.codec_type === "subtitle") ?? [];
          const subtitleTracks = subtitleStreams.map((s, idx) => {
            const codec = s.codec_name?.toLowerCase() ?? null;
            return {
              index: idx,
              language: s.tags?.language ?? null,
              title: s.tags?.title ?? null,
              codec,
              isDefault: Boolean(s.disposition?.default),
              isForced: Boolean(s.disposition?.forced),
              isImageBased: isImageSubtitleCodec(codec)
            };
          });
          const videoCodec = videoStream?.codec_name?.toLowerCase() ?? null;
          const audioCodec = audioStream?.codec_name?.toLowerCase() ?? null;
          const audioChannels = typeof audioStream?.channels === "number" ? audioStream.channels : null;
          const audioSampleRate = audioStream?.sample_rate ? Number.parseInt(audioStream.sample_rate, 10) || null : null;
          const audioLanguage = audioStream?.tags?.language ?? null;
          const pixelFormat = videoStream?.pix_fmt?.toLowerCase() ?? null;
          const videoProfile = videoStream?.profile ?? null;
          const badPixelOrProfile = isTenBitOrUnsupportedProfile(videoProfile, pixelFormat);
          const videoDirectOk = Boolean(videoCodec && BROWSER_DIRECT_VIDEO_CODECS.has(videoCodec) && !badPixelOrProfile);
          const videoRemuxOk = Boolean(videoCodec && BROWSER_REMUX_VIDEO_CODECS.has(videoCodec) && !badPixelOrProfile);
          const audioCodecOk = !audioCodec || BROWSER_SAFE_AUDIO_CODECS.has(audioCodec);
          const audioOddSampleRate = Boolean(
            audioSampleRate && audioSampleRate !== 48e3 && audioSampleRate !== 44100
          );
          const audioOk = audioCodecOk && !audioOddSampleRate;
          const containerOk = compat === "native";
          let recommendedMode = "direct";
          let reason = null;
          if (containerOk && videoDirectOk && audioOk) {
            recommendedMode = "direct";
          } else if (caps.ffmpegAvailable && videoRemuxOk) {
            recommendedMode = "remux";
            if (!containerOk) {
              reason = `Remuxing .${ext ?? "video"} container for smooth HLS playback`;
            } else if (!audioCodecOk) {
              reason = `Converting ${audioCodec?.toUpperCase()} audio to stereo 48 kHz AAC`;
            } else if (audioOddSampleRate) {
              reason = `Resampling ${audioSampleRate} Hz audio to 48 kHz AAC`;
            }
          } else if (caps.ffmpegAvailable) {
            recommendedMode = "transcode";
            if (videoCodec && !BROWSER_DIRECT_VIDEO_CODECS.has(videoCodec)) {
              reason = `Transcoding ${videoCodec.toUpperCase()} video to H.264 for playback`;
            } else if (badPixelOrProfile) {
              reason = `Converting ${videoProfile || pixelFormat || "10-bit"} video to 8-bit H.264`;
            } else if (!containerOk) {
              reason = `Transcoding .${ext ?? "video"} for synchronized playback`;
            } else if (!audioCodecOk) {
              reason = `Transcoding ${audioCodec?.toUpperCase()} audio to stereo 48 kHz AAC`;
            } else if (audioOddSampleRate) {
              reason = `Resampling ${audioSampleRate} Hz audio to 48 kHz AAC`;
            }
          }
          resolve({
            container: data.format?.format_name?.split(",")[0] ?? ext,
            videoCodec,
            audioCodec,
            pixelFormat,
            videoProfile,
            duration: data.format?.duration ? Number.parseFloat(data.format.duration) : null,
            width: videoStream?.width ?? null,
            height: videoStream?.height ?? null,
            bitrate: data.format?.bit_rate ? Number.parseInt(data.format.bit_rate, 10) : null,
            needsTranscode: recommendedMode !== "direct",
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
            subtitleTracks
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
  createFragmentedMp4Stream(source, options = {}) {
    const safeAudioIdx = typeof options.audioStreamIndex === "number" && Number.isInteger(options.audioStreamIndex) && options.audioStreamIndex >= 0 && options.audioStreamIndex < 64 ? options.audioStreamIndex : 0;
    const args = [
      "-hide_banner",
      "-loglevel",
      "warning"
    ];
    if (source.kind === "file") {
      if (options.startTimeSec && options.startTimeSec > 0 && Number.isFinite(options.startTimeSec)) {
        args.push("-ss", String(options.startTimeSec.toFixed(2)));
      }
      args.push("-fflags", "+discardcorrupt", "-i", source.filePath);
    } else {
      args.push(
        "-fflags",
        "+discardcorrupt",
        "-probesize",
        "6000000",
        "-analyzeduration",
        "4000000",
        "-i",
        "pipe:0"
      );
    }
    args.push("-map", "0:V:0?", "-map", `0:a:${safeAudioIdx}?`, "-sn", "-dn");
    if (options.copyVideo) {
      args.push("-c:v", "copy");
    } else {
      args.push(
        "-c:v",
        "libx264",
        "-preset",
        "superfast",
        "-crf",
        "23",
        "-maxrate",
        "6M",
        "-bufsize",
        "12M",
        "-profile:v",
        "main",
        "-level",
        "4.1",
        "-pix_fmt",
        "yuv420p",
        "-vf",
        "scale='min(1920,iw)':-2",
        "-g",
        "48",
        "-keyint_min",
        "48",
        "-sc_threshold",
        "0"
      );
    }
    args.push(
      "-c:a",
      "aac",
      "-b:a",
      "192k",
      "-ar",
      "48000",
      "-ac",
      "2",
      "-af",
      "aresample=async=1:first_pts=0",
      "-movflags",
      "frag_keyframe+empty_moov+default_base_moof",
      "-f",
      "mp4",
      "pipe:1"
    );
    const proc = spawn("ffmpeg", args, { shell: false });
    let stderrTail = "";
    proc.stderr.on("data", (chunk) => {
      stderrTail = (stderrTail + chunk.toString("utf8")).slice(-2048);
    });
    if (source.kind === "stream") {
      const inputStream = source.stream;
      inputStream.on("error", () => {
        if (!proc.killed) proc.kill("SIGKILL");
      });
      proc.stdin.on("error", () => {
        inputStream.destroy();
      });
      inputStream.pipe(proc.stdin);
    }
    return {
      process: proc,
      output: proc.stdout,
      getLastError: () => stderrTail.trim()
    };
  }
  /**
   * Extracts a single text-based embedded subtitle stream from a verified local video file
   * and converts it into sanitized WebVTT (capped at 2 MB, shell-free spawn).
   */
  async extractEmbeddedSubtitleToVtt(filePath, subtitleIndex) {
    if (!Number.isInteger(subtitleIndex) || subtitleIndex < 0 || subtitleIndex >= 64) {
      throw new Error("Invalid subtitle track index.");
    }
    const caps = await this.detectCapabilities();
    if (!caps.ffmpegAvailable) {
      throw new Error("FFmpeg is required to extract embedded subtitles.");
    }
    return new Promise((resolve, reject) => {
      const args = [
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        filePath,
        "-map",
        `0:s:${subtitleIndex}`,
        "-c:s",
        "webvtt",
        "-f",
        "webvtt",
        "pipe:1"
      ];
      const proc = spawn("ffmpeg", args, { shell: false });
      const chunks = [];
      let totalBytes = 0;
      let stderrTail = "";
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        if (!proc.killed) proc.kill("SIGKILL");
        reject(new Error("Subtitle extraction timed out."));
      }, 2e4);
      proc.stdout.on("data", (chunk) => {
        if (settled) return;
        totalBytes += chunk.length;
        if (totalBytes > MAX_SUBTITLE_FILE_BYTES) {
          settled = true;
          clearTimeout(timer);
          if (!proc.killed) proc.kill("SIGKILL");
          reject(new Error("Extracted subtitle track exceeds the 2 MB limit."));
          return;
        }
        chunks.push(chunk);
      });
      proc.stderr.on("data", (chunk) => {
        stderrTail = (stderrTail + chunk.toString("utf8")).slice(-1024);
      });
      proc.on("error", (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      });
      proc.on("close", (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (code !== 0) {
          reject(new Error(stderrTail.trim() || "Unable to extract this embedded subtitle track."));
          return;
        }
        resolve(normalizeToWebVtt(Buffer.concat(chunks).toString("utf8"), "vtt"));
      });
    });
  }
  /**
   * Spawns a progressive FFmpeg demuxer that extracts a single text-based embedded
   * subtitle track from a sequential input stream and flushes WebVTT cues live.
   */
  createLiveSubtitleStream(inputStream, subtitleIndex) {
    if (!Number.isInteger(subtitleIndex) || subtitleIndex < 0 || subtitleIndex >= 64) {
      throw new Error("Invalid subtitle track index.");
    }
    const args = [
      "-hide_banner",
      "-loglevel",
      "error",
      "-fflags",
      "+discardcorrupt",
      "-probesize",
      "6000000",
      "-analyzeduration",
      "4000000",
      "-i",
      "pipe:0",
      "-map",
      `0:s:${subtitleIndex}`,
      "-vn",
      "-an",
      "-dn",
      "-c:s",
      "webvtt",
      "-flush_packets",
      "1",
      "-f",
      "webvtt",
      "pipe:1"
    ];
    const proc = spawn("ffmpeg", args, { shell: false });
    let stderrTail = "";
    proc.stderr.on("data", (chunk) => {
      stderrTail = (stderrTail + chunk.toString("utf8")).slice(-1024);
    });
    inputStream.on("error", () => {
      if (!proc.killed) proc.kill("SIGKILL");
    });
    proc.stdin.on("error", () => {
      inputStream.destroy();
    });
    inputStream.pipe(proc.stdin);
    return {
      process: proc,
      output: proc.stdout,
      getLastError: () => stderrTail.trim()
    };
  }
};

// src/streaming/HlsSessionManager.ts
import { spawn as spawn2 } from "node:child_process";
import crypto from "node:crypto";
import fs3 from "node:fs";
import path3 from "node:path";
var SESSION_ID_REGEX = /^[a-f0-9]{24}$/;
var SEGMENT_FILE_REGEX = /^seg_\d{4,6}\.ts$/;
var IDLE_TIMEOUT_MS = 30 * 60 * 1e3;
var FIRST_SEGMENT_WAIT_MS = 3e4;
var HlsSessionManager = class {
  constructor(cacheRootDir) {
    this.sessions = /* @__PURE__ */ new Map();
    this.cleanupTimer = null;
    this.baseDir = path3.resolve(cacheRootDir, ".hls-cache");
    this.wipeDirContents(this.baseDir);
    fs3.mkdirSync(this.baseDir, { recursive: true });
    this.cleanupTimer = setInterval(() => {
      const now = Date.now();
      for (const [id, session2] of this.sessions.entries()) {
        if (now - session2.lastAccessedAt > IDLE_TIMEOUT_MS) {
          this.destroySession(id);
        }
      }
    }, 3e4);
    this.cleanupTimer.unref?.();
  }
  wipeDirContents(dir) {
    try {
      if (fs3.existsSync(dir)) {
        fs3.rmSync(dir, { recursive: true, force: true });
      }
    } catch {
    }
  }
  isValidSessionId(id) {
    return SESSION_ID_REGEX.test(id);
  }
  async startOrReuseSession(params) {
    const infoHash = params.infoHash.toLowerCase();
    const startTimeSec = params.source.kind === "file" && Number.isFinite(params.startTimeSec) && params.startTimeSec > 0 ? Math.floor(params.startTimeSec) : 0;
    const audioStreamIndex = Number.isInteger(params.audioStreamIndex) && params.audioStreamIndex >= 0 && params.audioStreamIndex < 64 ? params.audioStreamIndex : 0;
    const canSeekArbitrary = params.source.kind === "file";
    const urlPrefix = params.urlPrefix ?? "";
    for (const existing of this.sessions.values()) {
      if (existing.infoHash === infoHash && existing.fileIndex === params.fileIndex && existing.mode === params.mode && existing.startTimeSec === startTimeSec && existing.audioStreamIndex === audioStreamIndex && existing.canSeekArbitrary === canSeekArbitrary && existing.exitCode === null) {
        existing.lastAccessedAt = Date.now();
        if (params.source.kind === "stream") {
          params.source.stream.destroy();
        }
        return {
          sessionId: existing.sessionId,
          playlistUrl: `${urlPrefix}/api/hls/${existing.sessionId}/playlist.m3u8`,
          mode: existing.mode,
          startTimeSec: existing.startTimeSec,
          audioStreamIndex: existing.audioStreamIndex,
          canSeekArbitrary: existing.canSeekArbitrary
        };
      }
    }
    for (const [id, existing] of this.sessions.entries()) {
      if (existing.infoHash === infoHash && existing.fileIndex === params.fileIndex) {
        this.destroySession(id);
      }
    }
    const sessionId = crypto.randomBytes(12).toString("hex");
    const dir = path3.resolve(this.baseDir, sessionId);
    if (!dir.startsWith(this.baseDir + path3.sep)) {
      throw new Error("Invalid HLS session directory.");
    }
    fs3.mkdirSync(dir, { recursive: true });
    const playlistPath = path3.join(dir, "playlist.m3u8");
    const segmentPattern = path3.join(dir, "seg_%04d.ts");
    const args = buildHlsArgs(params.source, {
      copyVideo: params.copyVideo,
      startTimeSec,
      audioStreamIndex,
      playlistPath,
      segmentPattern
    });
    const proc = spawn2("ffmpeg", args, { shell: false });
    const session2 = {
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
      inputStream: params.source.kind === "stream" ? params.source.stream : null,
      ended: false,
      lastAccessedAt: Date.now(),
      stderrTail: "",
      exitCode: null
    };
    proc.stderr.on("data", (chunk) => {
      session2.stderrTail = (session2.stderrTail + chunk.toString("utf8")).slice(-2048);
    });
    proc.on("close", (code) => {
      session2.exitCode = code ?? -1;
      session2.ended = true;
      if (session2.inputStream) {
        session2.inputStream.destroy();
        session2.inputStream = null;
      }
    });
    proc.on("error", (err) => {
      session2.stderrTail = (session2.stderrTail + "\n" + err.message).slice(-2048);
      session2.exitCode = -1;
      session2.ended = true;
    });
    if (params.source.kind === "stream") {
      const inputStream = params.source.stream;
      inputStream.on("error", () => {
        if (!proc.killed) proc.kill("SIGKILL");
      });
      proc.stdin.on("error", () => {
        inputStream.destroy();
      });
      inputStream.pipe(proc.stdin);
    }
    this.sessions.set(sessionId, session2);
    const ready = await this.waitForFirstSegment(session2, FIRST_SEGMENT_WAIT_MS);
    if (!this.sessions.has(sessionId)) {
      throw new Error("HLS session was superseded by a newer request.");
    }
    if (!ready) {
      if (session2.exitCode !== null && session2.exitCode !== 0) {
        const detail = session2.stderrTail.trim();
        this.destroySession(sessionId);
        throw new Error(detail ? `FFmpeg failed to start stream: ${detail}` : "Unable to start compatibility stream.");
      }
      if (!fs3.existsSync(session2.playlistPath)) {
        this.destroySession(sessionId);
        throw new Error("Stream took too long to prepare the first video segment. Peers may be slow \u2014 click Retry Playback.");
      }
    }
    return {
      sessionId,
      playlistUrl: `${urlPrefix}/api/hls/${sessionId}/playlist.m3u8`,
      mode: session2.mode,
      startTimeSec: session2.startTimeSec,
      audioStreamIndex: session2.audioStreamIndex,
      canSeekArbitrary: session2.canSeekArbitrary
    };
  }
  waitForFirstSegment(session2, timeoutMs) {
    return new Promise((resolve) => {
      const start = Date.now();
      const check = () => {
        if (!this.sessions.has(session2.sessionId)) return resolve(false);
        try {
          if (fs3.existsSync(session2.playlistPath)) {
            const content = fs3.readFileSync(session2.playlistPath, "utf8");
            const firstSegPath = path3.join(session2.dir, "seg_0000.ts");
            if (content.includes("#EXTINF:") && fs3.existsSync(firstSegPath) && fs3.statSync(firstSegPath).size > 0) {
              return resolve(true);
            }
          }
        } catch {
        }
        if (session2.ended) return resolve(false);
        if (Date.now() - start >= timeoutMs) return resolve(false);
        setTimeout(check, 150);
      };
      check();
    });
  }
  getPlaylist(sessionId) {
    if (!this.isValidSessionId(sessionId)) return null;
    const session2 = this.sessions.get(sessionId);
    if (!session2) return null;
    session2.lastAccessedAt = Date.now();
    try {
      if (!fs3.existsSync(session2.playlistPath)) return null;
      let content = fs3.readFileSync(session2.playlistPath, "utf8");
      if (session2.ended && !content.includes("#EXT-X-ENDLIST")) {
        content = content.trimEnd() + "\n#EXT-X-ENDLIST\n";
      }
      return { content, ended: session2.ended || content.includes("#EXT-X-ENDLIST") };
    } catch {
      return null;
    }
  }
  getSegmentPath(sessionId, filename) {
    if (!this.isValidSessionId(sessionId) || !SEGMENT_FILE_REGEX.test(filename)) return null;
    const session2 = this.sessions.get(sessionId);
    if (!session2) return null;
    session2.lastAccessedAt = Date.now();
    const resolved = path3.resolve(session2.dir, filename);
    if (!resolved.startsWith(session2.dir + path3.sep)) return null;
    return fs3.existsSync(resolved) ? resolved : null;
  }
  destroySession(sessionId) {
    const session2 = this.sessions.get(sessionId);
    if (!session2) return;
    this.sessions.delete(sessionId);
    if (session2.inputStream) {
      session2.inputStream.destroy();
      session2.inputStream = null;
    }
    try {
      if (!session2.process.killed) {
        session2.process.kill("SIGKILL");
      }
    } catch {
    }
    setTimeout(() => this.wipeDirContents(session2.dir), 150).unref?.();
  }
  destroyForTorrent(infoHash) {
    const lower = infoHash.toLowerCase();
    for (const [id, session2] of this.sessions.entries()) {
      if (session2.infoHash === lower) {
        this.destroySession(id);
      }
    }
  }
  clearAllSessions() {
    for (const id of Array.from(this.sessions.keys())) {
      this.destroySession(id);
    }
    this.wipeDirContents(this.baseDir);
    fs3.mkdirSync(this.baseDir, { recursive: true });
  }
  destroyAll() {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
    for (const id of Array.from(this.sessions.keys())) {
      this.destroySession(id);
    }
    this.wipeDirContents(this.baseDir);
  }
};

// src/streaming/LiveSubtitleManager.ts
var MAX_ACTIVE_SESSIONS = 2;
var MAX_CACHE_ENTRIES = 20;
var IDLE_TTL_MS = 2 * 60 * 1e3;
var INITIAL_WAIT_MS = 1800;
function sliceCompleteVttPrefix(raw) {
  const normalized = raw.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lastBreak = normalized.lastIndexOf("\n\n");
  if (lastBreak === -1) return "";
  return normalized.slice(0, lastBreak + 2);
}
function buildResult(rawVtt, status, error) {
  const safeRaw = status === "extracting" ? sliceCompleteVttPrefix(rawVtt) : rawVtt;
  const cues = safeRaw ? parseSubtitleCues(safeRaw, "vtt") : [];
  const vtt = cues.length > 0 ? normalizeToWebVtt(safeRaw, "vtt") : "WEBVTT\n";
  return {
    vtt,
    status,
    cueCount: cues.length,
    ...error ? { error } : {}
  };
}
var LiveSubtitleManager = class _LiveSubtitleManager {
  constructor(mediaPipeline) {
    this.mediaPipeline = mediaPipeline;
    this.sessions = /* @__PURE__ */ new Map();
    this.cache = /* @__PURE__ */ new Map();
    this.cleanupTimer = setInterval(() => this.pruneIdleSessions(), 30 * 1e3);
    this.cleanupTimer.unref?.();
  }
  static makeKey(infoHash, fileIndex, subtitleIndex) {
    return `${infoHash.toLowerCase()}:${fileIndex}:${subtitleIndex}`;
  }
  getCached(infoHash, fileIndex, subtitleIndex) {
    const key = _LiveSubtitleManager.makeKey(infoHash, fileIndex, subtitleIndex);
    const entry = this.cache.get(key);
    if (!entry) return null;
    this.cache.delete(key);
    this.cache.set(key, entry);
    return { vtt: entry.vtt, status: "complete", cueCount: entry.cueCount };
  }
  setCached(key, vtt) {
    const cueCount = parseSubtitleCues(vtt, "vtt").length;
    if (this.cache.has(key)) this.cache.delete(key);
    this.cache.set(key, { vtt, cueCount });
    if (this.cache.size > MAX_CACHE_ENTRIES) {
      const oldest = this.cache.keys().next().value;
      if (oldest) this.cache.delete(oldest);
    }
    return cueCount;
  }
  async extractFromCompletedFile(infoHash, fileIndex, subtitleIndex, filePath) {
    const key = _LiveSubtitleManager.makeKey(infoHash, fileIndex, subtitleIndex);
    const cached = this.getCached(infoHash, fileIndex, subtitleIndex);
    if (cached) {
      this.killSession(key);
      return cached;
    }
    this.killSession(key);
    const vtt = await this.mediaPipeline.extractEmbeddedSubtitleToVtt(filePath, subtitleIndex);
    const cueCount = this.setCached(key, vtt);
    return { vtt, status: "complete", cueCount };
  }
  async pollOrStartLive(infoHash, fileIndex, subtitleIndex, createInputStream) {
    const key = _LiveSubtitleManager.makeKey(infoHash, fileIndex, subtitleIndex);
    const cached = this.getCached(infoHash, fileIndex, subtitleIndex);
    if (cached) return cached;
    let session2 = this.sessions.get(key);
    const isFresh = !session2;
    if (session2) {
      session2.lastPolledAt = Date.now();
      if (session2.status === "complete") {
        const raw3 = Buffer.concat(session2.chunks).toString("utf8");
        const result2 = buildResult(raw3, "complete");
        this.sessions.delete(key);
        return result2;
      }
      if (session2.status === "error") {
        const raw3 = Buffer.concat(session2.chunks).toString("utf8");
        const result2 = buildResult(raw3, "error", session2.error);
        this.sessions.delete(key);
        return result2;
      }
      const raw2 = Buffer.concat(session2.chunks).toString("utf8");
      return buildResult(raw2, "extracting");
    }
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
    session2 = {
      key,
      infoHash: infoHash.toLowerCase(),
      fileIndex,
      subtitleIndex,
      proc,
      inputStream,
      chunks: [],
      totalBytes: 0,
      status: "extracting",
      error: void 0,
      lastPolledAt: Date.now(),
      firstCueResolvers: []
    };
    this.sessions.set(key, session2);
    const resolveWaiters = (target) => {
      if (target.firstCueResolvers.length === 0) return;
      const list = target.firstCueResolvers.splice(0, target.firstCueResolvers.length);
      for (const fn of list) fn();
    };
    let sawCueBlock = false;
    output.on("data", (chunk) => {
      if (!session2 || session2.status !== "extracting") return;
      session2.totalBytes += chunk.length;
      if (session2.totalBytes > MAX_SUBTITLE_FILE_BYTES) {
        session2.status = "error";
        session2.error = "Extracted subtitle track exceeds the 2 MB limit.";
        this.terminateProcess(session2);
        resolveWaiters(session2);
        return;
      }
      session2.chunks.push(chunk);
      if (!sawCueBlock) {
        const preview = Buffer.concat(session2.chunks).toString("utf8").replace(/\r\n/g, "\n");
        if (preview.includes("-->") && preview.includes("\n\n")) {
          sawCueBlock = true;
          resolveWaiters(session2);
        }
      }
    });
    proc.on("error", (err) => {
      if (!session2 || session2.status !== "extracting") return;
      session2.status = "error";
      session2.error = err.message || "Unable to start live subtitle extraction.";
      this.terminateProcess(session2);
      resolveWaiters(session2);
    });
    proc.on("close", (code) => {
      if (!session2) return;
      if (session2.status !== "extracting") {
        resolveWaiters(session2);
        return;
      }
      const raw2 = Buffer.concat(session2.chunks).toString("utf8");
      const normalized = normalizeToWebVtt(raw2, "vtt");
      const cueCount = parseSubtitleCues(normalized, "vtt").length;
      if (code === 0 && cueCount > 0) {
        session2.status = "complete";
        this.setCached(key, normalized);
      } else if (cueCount > 0) {
        session2.status = "error";
        session2.error = "Live subtitle stream ended early; extracted lines remain visible until the video finishes downloading.";
      } else {
        session2.status = "error";
        const tail = getLastError();
        if (/moov atom not found/i.test(tail)) {
          session2.error = "This MP4 stores its index at the end of the file, so embedded subtitles will unlock once the download finishes.";
        } else {
          session2.error = tail || "Live embedded subtitle extraction is unavailable while this file downloads.";
        }
      }
      resolveWaiters(session2);
    });
    if (isFresh && session2.status === "extracting") {
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, INITIAL_WAIT_MS);
        session2.firstCueResolvers.push(() => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
    const latest = this.sessions.get(key);
    if (!latest) {
      const cachedAfter = this.getCached(infoHash, fileIndex, subtitleIndex);
      return cachedAfter ?? { vtt: "WEBVTT\n", status: "error", cueCount: 0, error: "Subtitle stream closed." };
    }
    const raw = Buffer.concat(latest.chunks).toString("utf8");
    const result = buildResult(raw, latest.status, latest.error);
    if (latest.status !== "extracting") {
      this.sessions.delete(key);
    }
    return result;
  }
  stopForFile(infoHash, fileIndex, subtitleIndex) {
    const hashLower = infoHash.toLowerCase();
    for (const [key, session2] of this.sessions.entries()) {
      if (session2.infoHash === hashLower && session2.fileIndex === fileIndex && (subtitleIndex === void 0 || session2.subtitleIndex === subtitleIndex)) {
        this.killSession(key);
      }
    }
  }
  destroyForTorrent(infoHash) {
    const hashLower = infoHash.toLowerCase();
    for (const [key, session2] of this.sessions.entries()) {
      if (session2.infoHash === hashLower) {
        this.killSession(key);
      }
    }
    for (const key of this.cache.keys()) {
      if (key.startsWith(`${hashLower}:`)) {
        this.cache.delete(key);
      }
    }
  }
  clearAll() {
    for (const key of Array.from(this.sessions.keys())) {
      this.killSession(key);
    }
    this.cache.clear();
  }
  destroyAll() {
    clearInterval(this.cleanupTimer);
    this.clearAll();
  }
  pruneIdleSessions() {
    const now = Date.now();
    for (const [key, session2] of this.sessions.entries()) {
      if (now - session2.lastPolledAt > IDLE_TTL_MS || session2.status !== "extracting") {
        this.killSession(key);
      }
    }
  }
  terminateProcess(session2) {
    try {
      session2.inputStream.destroy();
    } catch {
    }
    try {
      if (!session2.proc.killed) session2.proc.kill("SIGKILL");
    } catch {
    }
  }
  killSession(key) {
    const session2 = this.sessions.get(key);
    if (!session2) return;
    this.sessions.delete(key);
    this.terminateProcess(session2);
  }
};

// src/torrent/TorrentEngine.ts
import { EventEmitter } from "node:events";
import fs4 from "node:fs";
import path4 from "node:path";
import WebTorrent from "webtorrent";
import parseTorrent, { toMagnetURI } from "parse-torrent";
function isPathInsideDir(baseDir, candidate, platform = process.platform) {
  const p = platform === "win32" ? path4.win32 : path4.posix;
  const resolvedBase = p.resolve(baseDir);
  const resolvedCandidate = p.resolve(candidate);
  const rel = p.relative(
    platform === "win32" ? resolvedBase.toLowerCase() : resolvedBase,
    platform === "win32" ? resolvedCandidate.toLowerCase() : resolvedCandidate
  );
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${p.sep}`) && !p.isAbsolute(rel);
}
var PIECE_BUCKET_COUNT = 120;
var METADATA_TIMEOUT_MS = 9e4;
var MAX_TRACKED_DISCOVERED_PEERS = 2e3;
var DEFAULT_TRACKERS = [
  "http://tracker.opentrackr.org:1337/announce",
  "udp://tracker.opentrackr.org:1337/announce",
  "udp://open.stealth.si:80/announce",
  "udp://tracker.torrent.eu.org:451/announce",
  "udp://explodie.org:6969/announce",
  "udp://exodus.desync.com:6969/announce",
  "udp://open.demonii.com:1337/announce",
  "http://tracker.dler.org:6969/announce",
  "udp://tracker.dler.org:6969/announce",
  "udp://tracker.bittor.pw:1337/announce"
];
var TorrentEngine = class extends EventEmitter {
  constructor(settingsStore, mediaPipeline, runtime) {
    super();
    this.managed = /* @__PURE__ */ new Map();
    this.tickTimer = null;
    this.destroyed = false;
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
      uploadLimit: settings.maxUploadSpeedKBps > 0 ? settings.maxUploadSpeedKBps * 1024 : -1
    });
    this.client.on("error", (err) => {
      this.emit("engineError", err.message);
    });
    this.tickTimer = setInterval(() => {
      if (!this.destroyed && this.managed.size > 0) {
        this.emit("update");
      }
    }, 1e3);
  }
  applySettings() {
    const settings = this.settingsStore.getAll();
    this.client.maxConns = settings.maxConnections;
    this.client.throttleDownload(
      settings.maxDownloadSpeedKBps > 0 ? settings.maxDownloadSpeedKBps * 1024 : -1
    );
    this.client.throttleUpload(
      settings.maxUploadSpeedKBps > 0 ? settings.maxUploadSpeedKBps * 1024 : -1
    );
  }
  getSaveDirectory(isTemporaryCache) {
    const settings = this.settingsStore.getAll();
    const base = path4.resolve(settings.downloadPath);
    const dir = isTemporaryCache ? path4.join(base, "cache") : path4.join(base, "downloads");
    fs4.mkdirSync(dir, { recursive: true });
    return dir;
  }
  checkDiskSpace(targetDir) {
    try {
      const statfs = fs4.statfsSync;
      if (typeof statfs === "function") {
        const s = statfs(targetDir);
        return {
          freeBytes: Number(s.bavail) * Number(s.bsize),
          totalBytes: Number(s.blocks) * Number(s.bsize)
        };
      }
    } catch {
    }
    return { freeBytes: null, totalBytes: null };
  }
  computeFolderSize(dirPath) {
    if (!fs4.existsSync(dirPath)) return 0;
    let total = 0;
    const stack = [dirPath];
    let visited = 0;
    while (stack.length > 0 && visited < 5e3) {
      const current = stack.pop();
      visited++;
      try {
        const entries = fs4.readdirSync(current, { withFileTypes: true });
        for (const entry of entries) {
          const full = path4.join(current, entry.name);
          if (entry.isDirectory()) {
            stack.push(full);
          } else if (entry.isFile()) {
            total += fs4.statSync(full).size;
          }
        }
      } catch {
      }
    }
    return total;
  }
  getStorageStats() {
    const settings = this.settingsStore.getAll();
    const base = path4.resolve(settings.downloadPath);
    const cacheDir = path4.join(base, "cache");
    fs4.mkdirSync(cacheDir, { recursive: true });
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
      activeStreamCount
    };
  }
  async clearCache() {
    const settings = this.settingsStore.getAll();
    const base = path4.resolve(settings.downloadPath);
    const cacheDir = path4.resolve(base, "cache");
    if (!cacheDir.startsWith(base + path4.sep)) {
      throw new Error("Invalid cache directory configuration.");
    }
    const activeHashes = /* @__PURE__ */ new Set();
    for (const item of this.managed.values()) {
      if (item.isTemporaryCache) activeHashes.add(item.infoHash.toLowerCase());
    }
    const beforeBytes = this.computeFolderSize(cacheDir);
    if (fs4.existsSync(cacheDir)) {
      const entries = fs4.readdirSync(cacheDir, { withFileTypes: true });
      for (const entry of entries) {
        const entryPath = path4.resolve(cacheDir, entry.name);
        if (!entryPath.startsWith(cacheDir + path4.sep)) continue;
        let isActive = false;
        for (const item of this.managed.values()) {
          if (item.isTemporaryCache && path4.resolve(item.savePath, item.torrent.name || "") === entryPath) {
            isActive = true;
            break;
          }
        }
        if (isActive && activeHashes.size > 0) continue;
        try {
          fs4.rmSync(entryPath, { recursive: true, force: true });
        } catch {
        }
      }
    }
    const afterBytes = this.computeFolderSize(cacheDir);
    const clearedBytes = Math.max(0, beforeBytes - afterBytes);
    this.emit("update");
    return { clearedBytes, storage: this.getStorageStats() };
  }
  async addMagnet(rawMagnetURI, options = {}) {
    const validation = validateMagnetURI(rawMagnetURI);
    if (!validation.valid || !validation.normalizedMagnet) {
      throw new Error(validation.error ?? "Invalid magnet link.");
    }
    let parsedHash = validation.infoHash?.toLowerCase();
    try {
      const parsed = parseTorrent(validation.normalizedMagnet);
      if (parsed.infoHash) parsedHash = parsed.infoHash.toLowerCase();
    } catch {
      throw new Error("Could not parse this magnet link. Verify that it is complete and properly formatted.");
    }
    if (parsedHash && this.managed.has(parsedHash)) {
      const existing = this.managed.get(parsedHash);
      if (existing.userPaused || existing.torrent.paused) {
        return this.resume(parsedHash);
      }
      this.emit("update");
      return this.serializeTorrent(existing);
    }
    const settings = this.settingsStore.getAll();
    const isTemporaryCache = options.saveMode ? options.saveMode === "cache" : !settings.keepFilesAfterStream;
    const savePath = this.getSaveDirectory(isTemporaryCache);
    const disk = this.checkDiskSpace(savePath);
    if (disk.freeBytes !== null && disk.freeBytes < 64 * 1024 * 1024) {
      throw new Error("Insufficient disk space. Free up space or change the cache folder in Settings.");
    }
    const torrent = this.client.add(validation.normalizedMagnet, {
      path: savePath,
      announce: DEFAULT_TRACKERS,
      destroyStoreOnDestroy: isTemporaryCache
    });
    const key = (parsedHash || torrent.infoHash || `pending-${Date.now()}`).toLowerCase();
    const entry = this.registerTorrent(key, torrent, isTemporaryCache, savePath, validation.displayName);
    if (options.autoSelectVideo !== false && torrent.ready) {
      this.autoSelectLargestVideo(entry);
    }
    this.emit("update");
    return this.serializeTorrent(entry);
  }
  async addTorrentBuffer(buffer, options = {}) {
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
      throw new Error("The selected .torrent file is empty.");
    }
    let parsed;
    try {
      parsed = parseTorrent(buffer);
      if (!parsed || !parsed.infoHash) {
        throw new Error("Missing info hash");
      }
    } catch {
      throw new Error("This file is not a valid BitTorrent (.torrent) file or it may be corrupted.");
    }
    const hash = parsed.infoHash.toLowerCase();
    if (this.managed.has(hash)) {
      const existing = this.managed.get(hash);
      if (existing.userPaused || existing.torrent.paused) {
        return this.resume(hash);
      }
      this.emit("update");
      return this.serializeTorrent(existing);
    }
    const settings = this.settingsStore.getAll();
    const isTemporaryCache = options.saveMode ? options.saveMode === "cache" : !settings.keepFilesAfterStream;
    const savePath = this.getSaveDirectory(isTemporaryCache);
    const disk = this.checkDiskSpace(savePath);
    if (disk.freeBytes !== null && disk.freeBytes < 64 * 1024 * 1024) {
      throw new Error("Insufficient disk space. Free up space or change the cache folder in Settings.");
    }
    const torrent = this.client.add(buffer, {
      path: savePath,
      announce: DEFAULT_TRACKERS,
      destroyStoreOnDestroy: isTemporaryCache
    });
    const entry = this.registerTorrent(hash, torrent, isTemporaryCache, savePath, parsed.name);
    if (options.autoSelectVideo !== false && torrent.ready) {
      this.autoSelectLargestVideo(entry);
    }
    this.emit("update");
    return this.serializeTorrent(entry);
  }
  registerTorrent(initialKey, torrent, isTemporaryCache, savePath, displayNameHint) {
    const entry = {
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
      discoveredPeers: /* @__PURE__ */ new Set()
    };
    this.managed.set(initialKey, entry);
    this.patchTorrentNetworking(torrent);
    this.startMetadataTimer(entry);
    torrent.on("infoHash", () => {
      if (torrent.infoHash) {
        const realHash = torrent.infoHash.toLowerCase();
        if (realHash !== entry.infoHash) {
          this.managed.delete(entry.infoHash);
          entry.infoHash = realHash;
          this.managed.set(realHash, entry);
          this.emit("update");
        }
      }
    });
    torrent.on("metadata", () => {
      if (entry.metadataTimer) {
        clearTimeout(entry.metadataTimer);
        entry.metadataTimer = null;
      }
      entry.metadataTimedOut = false;
      this.emit("metadataReady", this.serializeTorrent(entry));
      this.emit("update");
    });
    torrent.on("ready", () => {
      if (entry.metadataTimer) {
        clearTimeout(entry.metadataTimer);
        entry.metadataTimer = null;
      }
      entry.metadataTimedOut = false;
      const disk = this.checkDiskSpace(entry.savePath);
      if (disk.freeBytes !== null && torrent.length > 0 && disk.freeBytes < Math.min(torrent.length, 512 * 1024 * 1024)) {
        entry.errorMessage = "Low disk space detected for streaming cache. Free up space in Settings.";
      }
      if (entry.selectedFileIndex === null) {
        const videoFiles = torrent.files.map((f, idx) => ({ f, idx })).filter(({ f }) => isVideoFilename(f.name));
        if (videoFiles.length === 1) {
          this.applySequentialSelection(entry, videoFiles[0].idx);
        }
      } else {
        this.applySequentialSelection(entry, entry.selectedFileIndex);
      }
      this.emit("update");
    });
    torrent.on("wire", (wire) => {
      if (entry.metadataTimedOut && torrent.numPeers > 0) {
        entry.metadataTimedOut = false;
      }
      if (entry.userPaused) {
        try {
          wire.uninterested?.();
          wire.choke?.();
        } catch {
        }
      }
    });
    torrent.on("peer", (peer) => {
      if (entry.discoveredPeers.size < MAX_TRACKED_DISCOVERED_PEERS) {
        const id = typeof peer === "string" ? peer : peer?.id;
        if (id) entry.discoveredPeers.add(id);
      }
    });
    torrent.on("noPeers", () => {
      this.emit("update");
    });
    torrent.on("done", () => {
      this.emit("update");
    });
    torrent.on("error", (err) => {
      entry.errorMessage = err?.message || "An unexpected torrent connection error occurred.";
      this.emit("update");
    });
    return entry;
  }
  startMetadataTimer(entry) {
    if (entry.metadataTimer) {
      clearTimeout(entry.metadataTimer);
      entry.metadataTimer = null;
    }
    entry.metadataTimer = setTimeout(() => {
      if (!entry.torrent.ready && !entry.torrent.destroyed && !entry.userPaused) {
        entry.metadataTimedOut = true;
        this.emit("update");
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
  patchTorrentNetworking(torrent) {
    const internal = torrent;
    internal._getAnnounceOpts = () => {
      const hasLength = typeof torrent.length === "number" && Number.isFinite(torrent.length) && torrent.length > 0;
      return {
        left: hasLength ? Math.max(Math.floor(torrent.length - (torrent.downloaded || 0)), 0) : 1
      };
    };
    if (typeof internal._drain === "function") {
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
  autoSelectLargestVideo(entry) {
    const videos = entry.torrent.files.map((f, idx) => ({ f, idx })).filter(({ f }) => isVideoFilename(f.name)).sort((a, b) => b.f.length - a.f.length);
    if (videos.length > 0) {
      this.applySequentialSelection(entry, videos[0].idx);
    }
  }
  getFilePieceRange(torrent, file) {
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
  applySequentialSelection(entry, fileIndex) {
    const { torrent } = entry;
    const file = torrent.files[fileIndex];
    if (!file) return;
    entry.selectedFileIndex = fileIndex;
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
    try {
      torrent.select(startPiece, endPiece, 1);
      torrent.critical(startPiece, criticalEnd);
      const tailPieces = Math.max(1, Math.ceil(4 * 1024 * 1024 / pieceLength));
      const tailStart = Math.max(criticalEnd, endPiece - tailPieces);
      torrent.select(tailStart, endPiece, 2);
      entry.lastPriorityStartPiece = startPiece;
      entry.lastPriorityEndPiece = criticalEnd;
    } catch {
    }
  }
  selectFile(infoHash, fileIndex) {
    const entry = this.getManagedOrThrow(infoHash);
    if (!entry.torrent.ready) {
      entry.selectedFileIndex = fileIndex;
      return this.serializeTorrent(entry);
    }
    if (!entry.torrent.files[fileIndex]) {
      throw new Error("The requested video file was not found in this torrent.");
    }
    this.applySequentialSelection(entry, fileIndex);
    this.emit("update");
    return this.serializeTorrent(entry);
  }
  prioritizeByteRange(infoHash, fileIndex, startByte, endByte) {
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
      endByte !== void 0 ? endByte - clampedStart : 8 * 1024 * 1024
    );
    const reqEndPiece = Math.min(endPiece, reqStartPiece + Math.max(2, Math.ceil(windowBytes / pieceLength)));
    try {
      entry.torrent.critical(reqStartPiece, reqEndPiece);
      entry.torrent.select(reqStartPiece, Math.min(endPiece, reqEndPiece + 6), 2);
      entry.lastPriorityStartPiece = reqStartPiece;
      entry.lastPriorityEndPiece = reqEndPiece;
    } catch {
    }
  }
  getFileReadStream(infoHash, fileIndex, range) {
    const entry = this.getManagedOrThrow(infoHash);
    if (!entry.torrent.ready) {
      throw new Error("Torrent metadata is not ready yet. Please wait for peers to respond.");
    }
    const file = entry.torrent.files[fileIndex];
    if (!file) {
      throw new Error("The selected video file is no longer available in this torrent.");
    }
    const start = range ? range.start : 0;
    const end = range ? range.end : Math.max(0, file.length - 1);
    if (!entry.userPaused) {
      this.prioritizeByteRange(infoHash, fileIndex, start, Math.min(file.length - 1, start + 6 * 1024 * 1024));
    }
    const stream = file.createReadStream(range ? { start, end } : void 0);
    return { file, stream, torrent: entry.torrent };
  }
  /**
   * Opens a sequential read stream without modifying CineFlow's active video piece
   * priority window (used for progressive embedded subtitle extraction).
   */
  createPassiveReadStream(infoHash, fileIndex) {
    const entry = this.getManagedOrThrow(infoHash);
    if (!entry.torrent.ready) {
      throw new Error("Torrent metadata is not ready yet.");
    }
    const file = entry.torrent.files[fileIndex];
    if (!file) {
      throw new Error("The selected video file is no longer available in this torrent.");
    }
    return file.createReadStream();
  }
  /**
   * Returns the resolved on-disk path ONLY when the selected file has completely finished
   * downloading and resides strictly inside the torrent's configured savePath directory.
   */
  getVerifiedCompleteFilePath(infoHash, fileIndex) {
    const entry = this.managed.get(infoHash.toLowerCase());
    if (!entry || !entry.torrent.ready) return null;
    const file = entry.torrent.files[fileIndex];
    if (!file) return null;
    const reportedProgressComplete = file.progress >= 0.999;
    const reportedBytesComplete = file.length > 0 && file.downloaded >= file.length;
    if (!reportedProgressComplete && !reportedBytesComplete) return null;
    const baseDirs = Array.from(
      new Set([entry.savePath, entry.torrent.path].filter((dir) => Boolean(dir)))
    );
    for (const rawBase of baseDirs) {
      const baseDir = path4.resolve(rawBase);
      const candidate = path4.resolve(baseDir, file.path);
      if (!isPathInsideDir(baseDir, candidate)) continue;
      try {
        if (!fs4.existsSync(candidate)) continue;
        const stat = fs4.statSync(candidate);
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
  async readSubtitleFileAsVtt(infoHash, fileIndex) {
    const entry = this.getManagedOrThrow(infoHash);
    if (!entry.torrent.ready) {
      throw new Error("Torrent metadata is not ready yet.");
    }
    const file = entry.torrent.files[fileIndex];
    if (!file || !isSubtitleFilename(file.name)) {
      throw new Error("Subtitle file not found in this torrent.");
    }
    if (file.length > MAX_SUBTITLE_FILE_BYTES) {
      throw new Error("This subtitle file is larger than the 2 MB limit.");
    }
    const ext = getFileExtension(file.name);
    const localPath = this.getVerifiedCompleteFilePath(infoHash, fileIndex);
    if (localPath) {
      const buf = fs4.readFileSync(localPath);
      return normalizeToWebVtt(decodeSubtitleBytes(buf), ext);
    }
    if (!entry.userPaused) {
      try {
        const { startPiece, endPiece } = this.getFilePieceRange(entry.torrent, file);
        entry.torrent.select(startPiece, endPiece, 2);
        entry.torrent.critical(startPiece, endPiece);
      } catch {
        try {
          file.select();
        } catch {
        }
      }
    }
    const raw = await new Promise((resolve, reject) => {
      const chunks = [];
      let total = 0;
      let settled = false;
      const stream = file.createReadStream();
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        stream.destroy();
        reject(new Error("Timed out downloading subtitle file from peers. Try again in a moment."));
      }, 45e3);
      stream.on("data", (chunk) => {
        if (settled) return;
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        total += buf.length;
        if (total > MAX_SUBTITLE_FILE_BYTES) {
          settled = true;
          clearTimeout(timer);
          stream.destroy();
          reject(new Error("This subtitle file is larger than the 2 MB limit."));
          return;
        }
        chunks.push(buf);
      });
      stream.on("end", () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(decodeSubtitleBytes(Buffer.concat(chunks)));
      });
      stream.on("error", (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      });
    });
    return normalizeToWebVtt(raw, ext);
  }
  pause(infoHash) {
    const entry = this.getManagedOrThrow(infoHash);
    entry.userPaused = true;
    const torrent = entry.torrent;
    torrent.pause();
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
      }
    }
    if (Array.isArray(torrent.wires)) {
      for (const wire of torrent.wires) {
        try {
          wire.uninterested?.();
          wire.choke?.();
        } catch {
        }
      }
    }
    this.emit("update");
    return this.serializeTorrent(entry);
  }
  resume(infoHash) {
    const entry = this.getManagedOrThrow(infoHash);
    entry.userPaused = false;
    entry.torrent.resume();
    const wires = entry.torrent.wires;
    if (Array.isArray(wires)) {
      for (const wire of wires) {
        try {
          wire.unchoke?.();
        } catch {
        }
      }
    }
    if (entry.selectedFileIndex !== null && entry.torrent.ready) {
      this.applySequentialSelection(entry, entry.selectedFileIndex);
    } else if (!entry.torrent.ready) {
      entry.metadataTimedOut = false;
      this.startMetadataTimer(entry);
    }
    try {
      entry.torrent._drain?.();
    } catch {
    }
    this.emit("update");
    return this.serializeTorrent(entry);
  }
  async remove(infoHash, deleteData) {
    const key = infoHash.toLowerCase();
    const entry = this.managed.get(key);
    if (!entry) return;
    if (entry.metadataTimer) {
      clearTimeout(entry.metadataTimer);
      entry.metadataTimer = null;
    }
    const shouldDestroyStore = deleteData || entry.isTemporaryCache;
    const torrentName = entry.torrent.name;
    const savePath = path4.resolve(entry.savePath);
    const torrentPath = torrentName && typeof entry.torrent.path === "string" && entry.torrent.path ? path4.resolve(entry.torrent.path, torrentName) : null;
    this.managed.delete(key);
    this.emit("update");
    try {
      const internal = entry.torrent;
      internal.pause?.();
      if (Array.isArray(internal.wires)) {
        for (const wire of internal.wires) {
          try {
            wire.uninterested?.();
            wire.choke?.();
          } catch {
          }
        }
      }
    } catch {
    }
    await new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(done, 3e3);
      try {
        entry.torrent.destroy({ destroyStore: shouldDestroyStore }, () => done());
      } catch {
        done();
      }
    });
    if (shouldDestroyStore && torrentPath && torrentPath.startsWith(savePath + path4.sep)) {
      setTimeout(() => {
        try {
          if (fs4.existsSync(torrentPath)) {
            fs4.rmSync(torrentPath, { recursive: true, force: true });
          }
        } catch {
        }
      }, 400).unref?.();
    }
    this.emit("update");
  }
  getSummary(infoHash) {
    const entry = this.managed.get(infoHash.toLowerCase());
    return entry ? this.serializeTorrent(entry) : null;
  }
  listSummaries() {
    return Array.from(this.managed.values()).sort((a, b) => b.addedAt - a.addedAt).map((entry) => this.serializeTorrent(entry));
  }
  getManagedOrThrow(infoHash) {
    const entry = this.managed.get(infoHash.toLowerCase());
    if (!entry) {
      throw new Error("This torrent is no longer active. Re-add it from your Library or paste the magnet link again.");
    }
    return entry;
  }
  countSeeders(torrent) {
    if (!torrent.wires?.length) return 0;
    const pieceCount = torrent.pieces?.length ?? 0;
    let seeders = 0;
    for (const wire of torrent.wires) {
      if (wire.type === "webSeed") {
        seeders++;
        continue;
      }
      const bf = wire.peerPieces;
      if (!bf || pieceCount === 0) continue;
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
  buildPieceMap(entry) {
    const { torrent } = entry;
    const totalPieces = torrent.pieces?.length ?? 0;
    if (totalPieces === 0 || !torrent.bitfield) return [];
    const bucketCount = Math.min(PIECE_BUCKET_COUNT, totalPieces);
    const buckets = [];
    const piecesPerBucket = totalPieces / bucketCount;
    for (let b = 0; b < bucketCount; b++) {
      const start = Math.floor(b * piecesPerBucket);
      const end = Math.max(start + 1, Math.floor((b + 1) * piecesPerBucket));
      let have = 0;
      const count = end - start;
      for (let p = start; p < end && p < totalPieces; p++) {
        if (torrent.bitfield.get(p)) have++;
      }
      const priority = entry.selectedFileIndex !== null && start <= entry.lastPriorityEndPiece && end >= entry.lastPriorityStartPiece;
      buckets.push({
        ratio: count > 0 ? have / count : 0,
        priority
      });
    }
    return buckets;
  }
  computeBufferStats(entry) {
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
    const readyToPlay = contiguousBytes >= target && file.downloaded > 0 || file.progress >= 0.99;
    return {
      bufferedBytes,
      bufferTargetBytes: target,
      bufferPercent: ratio,
      readyToPlay
    };
  }
  serializeTorrent(entry) {
    const { torrent } = entry;
    const files = torrent.ready ? torrent.files.map((f, index) => ({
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
      compatibility: getPlaybackCompatibility(f.name)
    })) : [];
    const videoFiles = files.filter((f) => f.isVideo);
    const numSeeders = this.countSeeders(torrent);
    const buffer = this.computeBufferStats(entry);
    let status = "connecting";
    let statusMessage = "Connecting to swarm and DHT...";
    const isPaused = entry.userPaused || Boolean(torrent.paused);
    if (entry.errorMessage) {
      status = "error";
      statusMessage = entry.errorMessage;
    } else if (isPaused) {
      status = "paused";
      statusMessage = "Paused";
    } else if (!torrent.ready) {
      const discovered = entry.discoveredPeers.size;
      if (entry.metadataTimedOut && torrent.numPeers === 0) {
        status = "no_peers";
        statusMessage = discovered > 0 ? `Found ${discovered} peer${discovered === 1 ? "" : "s"}, but none responded with metadata yet. Still retrying...` : "No peers found via DHT or trackers yet. The torrent may have no active seeders.";
      } else if (torrent.numPeers > 0) {
        status = "fetching_metadata";
        statusMessage = `Retrieving metadata from ${torrent.numPeers} peer${torrent.numPeers === 1 ? "" : "s"}...`;
      } else if (discovered > 0) {
        status = "connecting";
        statusMessage = `Found ${discovered} peer${discovered === 1 ? "" : "s"} \u2014 connecting to retrieve metadata...`;
      } else {
        status = "connecting";
        statusMessage = "Searching DHT and trackers for peers...";
      }
    } else if (videoFiles.length === 0) {
      status = "error";
      statusMessage = "No supported video files were found in this torrent.";
    } else if (torrent.done || torrent.progress >= 1) {
      status = "seeding";
      statusMessage = "Download complete \u2014 ready for instant playback";
    } else if (torrent.numPeers === 0) {
      status = "no_peers";
      statusMessage = "Waiting for available peers and seeders...";
    } else if (entry.selectedFileIndex === null && videoFiles.length > 1) {
      status = "ready";
      statusMessage = `Found ${videoFiles.length} video files \u2014 choose one to stream`;
    } else if (buffer.readyToPlay) {
      status = "streaming";
      statusMessage = "Buffered sequentially and ready to stream";
    } else {
      status = "buffering";
      statusMessage = `Buffering starting segments (${Math.round(buffer.bufferPercent * 100)}%)...`;
    }
    let safeMagnet = torrent.magnetURI || "";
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
      timeRemaining: isPaused ? null : Number.isFinite(torrent.timeRemaining) && torrent.timeRemaining > 0 ? torrent.timeRemaining : null,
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
      videoFiles
    };
  }
  async destroy() {
    this.destroyed = true;
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    for (const entry of this.managed.values()) {
      if (entry.metadataTimer) clearTimeout(entry.metadataTimer);
    }
    await new Promise((resolve) => {
      try {
        this.client.destroy(() => resolve());
      } catch {
        resolve();
      }
    });
  }
};

// src/core/StreamioCore.ts
var StreamioCore = class extends EventEmitter2 {
  constructor(options) {
    super();
    this.lastEmitTime = 0;
    const baseDataDir = options.dataDir ?? path5.join(os.homedir(), ".streamio");
    const defaultDownloadPath = options.defaultDownloadPath ?? path5.join(os.tmpdir(), "streamio-storage");
    this.settings = new SettingsStore(baseDataDir, defaultDownloadPath);
    this.library = new LibraryStore(baseDataDir);
    this.mediaPipeline = new MediaPipeline();
    this.hls = new HlsSessionManager(defaultDownloadPath);
    this.liveSubtitles = new LiveSubtitleManager(this.mediaPipeline);
    this.engine = new TorrentEngine(this.settings, this.mediaPipeline, options.runtime);
    this.mediaPipeline.detectCapabilities().then(() => {
      this.emitSnapshot(true);
    });
    this.engine.on("metadataReady", (summary) => {
      const target = (summary.selectedFileIndex !== null ? summary.files[summary.selectedFileIndex] : null) ?? summary.videoFiles[0];
      if (target) {
        this.library.upsertTorrentEntry({
          infoHash: summary.infoHash,
          name: summary.name,
          fileName: target.name,
          fileIndex: target.index,
          fileSize: target.length,
          magnetURI: summary.magnetURI,
          isTemporaryCache: summary.isTemporaryCache
        });
      }
      this.emitSnapshot(true);
    });
    this.engine.on("update", () => {
      this.emitSnapshot(false);
    });
  }
  emitSnapshot(force) {
    const now = Date.now();
    if (!force && now - this.lastEmitTime < 450) return;
    this.lastEmitTime = now;
    this.emit("snapshot", this.getSnapshot());
  }
  getSnapshot() {
    return {
      torrents: this.engine.listSummaries(),
      library: this.library.getAll(),
      settings: this.settings.getAll(),
      storage: this.engine.getStorageStats(),
      timestamp: Date.now()
    };
  }
  async addMagnet(req) {
    const summary = await this.engine.addMagnet(req.magnetURI, {
      saveMode: req.saveMode,
      autoSelectVideo: req.autoSelectVideo
    });
    this.emitSnapshot(true);
    return summary;
  }
  async addTorrentBuffer(buffer, saveMode) {
    const summary = await this.engine.addTorrentBuffer(buffer, { saveMode });
    this.emitSnapshot(true);
    return summary;
  }
  selectFile(infoHash, fileIndex) {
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
        isTemporaryCache: summary.isTemporaryCache
      });
    }
    this.emitSnapshot(true);
    return summary;
  }
  pauseTorrent(infoHash) {
    const s = this.engine.pause(infoHash);
    this.emitSnapshot(true);
    return s;
  }
  resumeTorrent(infoHash) {
    const s = this.engine.resume(infoHash);
    this.emitSnapshot(true);
    return s;
  }
  async removeTorrent(infoHash, deleteData) {
    this.hls.destroyForTorrent(infoHash);
    this.liveSubtitles.destroyForTorrent(infoHash);
    await this.engine.remove(infoHash, deleteData);
    this.emitSnapshot(true);
  }
  async getEmbeddedSubtitleLive(infoHash, fileIndex, subtitleIndex) {
    if (!Number.isInteger(subtitleIndex) || subtitleIndex < 0 || subtitleIndex >= 64) {
      throw new Error("Invalid embedded subtitle index.");
    }
    const summary = this.engine.getSummary(infoHash);
    const fileInfo = summary?.files[fileIndex];
    if (!summary || !summary.metadataReady || !fileInfo) {
      throw new Error("Video file not found in this torrent.");
    }
    const cached = this.liveSubtitles.getCached(infoHash, fileIndex, subtitleIndex);
    if (cached) return cached;
    const caps = await this.mediaPipeline.detectCapabilities();
    if (!caps.ffmpegAvailable) {
      return {
        vtt: "WEBVTT\n",
        status: "error",
        cueCount: 0,
        error: "FFmpeg is required to extract embedded subtitles. Upload an .srt/.vtt file instead."
      };
    }
    const localFilePath = this.engine.getVerifiedCompleteFilePath(infoHash, fileIndex);
    if (localFilePath) {
      const probe = await this.mediaPipeline.probeSource(localFilePath, fileInfo.name, true);
      const track = probe.subtitleTracks?.find((t) => t.index === subtitleIndex);
      if (!track) throw new Error("Embedded subtitle track not found.");
      if (track.isImageBased) {
        return {
          vtt: "WEBVTT\n",
          status: "error",
          cueCount: 0,
          error: `Image-based subtitles (${track.codec?.toUpperCase() || "PGS/VobSub"}) are not supported as text overlays.`
        };
      }
      return this.liveSubtitles.extractFromCompletedFile(infoHash, fileIndex, subtitleIndex, localFilePath);
    }
    return this.liveSubtitles.pollOrStartLive(
      infoHash,
      fileIndex,
      subtitleIndex,
      () => this.engine.createPassiveReadStream(infoHash, fileIndex)
    );
  }
  stopLiveEmbeddedSubtitle(infoHash, fileIndex, subtitleIndex) {
    this.liveSubtitles.stopForFile(infoHash, fileIndex, subtitleIndex);
  }
  notifySeek(infoHash, fileIndex, byteOffset) {
    this.engine.prioritizeByteRange(infoHash, fileIndex, byteOffset);
  }
  updateLibraryProgress(req) {
    const entry = this.library.updateProgress(req);
    this.emitSnapshot(false);
    return entry;
  }
  removeLibraryEntry(infoHash, fileIndex) {
    this.library.remove(infoHash, fileIndex);
    this.emitSnapshot(true);
  }
  updateSettings(partial) {
    const next = this.settings.update(partial);
    this.engine.applySettings();
    this.emitSnapshot(true);
    return next;
  }
  async clearCache() {
    this.hls.clearAllSessions();
    this.liveSubtitles.clearAll();
    const result = await this.engine.clearCache();
    this.emitSnapshot(true);
    return result;
  }
  async shutdown() {
    this.hls.destroyAll();
    this.liveSubtitles.destroyAll();
    await this.engine.destroy();
  }
};

// src/streaming/StreamServer.ts
function registerStreamRoutes(app2, core2, getLocalBaseUrl) {
  app2.get("/api/subtitles/:infoHash/torrent/:fileIndex", async (req, res) => {
    const infoHash = String(req.params.infoHash ?? "").trim();
    const fileIndex = Number.parseInt(String(req.params.fileIndex ?? ""), 10);
    if (!isValidInfoHash(infoHash) || !Number.isInteger(fileIndex) || fileIndex < 0) {
      res.status(400).json({ error: "Invalid subtitle request." });
      return;
    }
    try {
      const vtt = await core2.engine.readSubtitleFileAsVtt(infoHash, fileIndex);
      res.setHeader("Content-Type", "text/vtt; charset=utf-8");
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.send(vtt);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Unable to load subtitle file.";
      const status = message.includes("2 MB") ? 413 : message.includes("not found") || message.includes("no longer active") ? 404 : 500;
      res.status(status).json({ error: message });
    }
  });
  app2.get("/api/subtitles/:infoHash/:fileIndex/embedded/:subtitleIndex/live", async (req, res) => {
    const infoHash = String(req.params.infoHash ?? "").trim();
    const fileIndex = Number.parseInt(String(req.params.fileIndex ?? ""), 10);
    const subtitleIndex = Number.parseInt(String(req.params.subtitleIndex ?? ""), 10);
    if (!isValidInfoHash(infoHash) || !Number.isInteger(fileIndex) || fileIndex < 0 || !Number.isInteger(subtitleIndex) || subtitleIndex < 0 || subtitleIndex >= 64) {
      res.status(400).json({ error: "Invalid embedded subtitle request." });
      return;
    }
    try {
      const result = await core2.getEmbeddedSubtitleLive(infoHash, fileIndex, subtitleIndex);
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Unable to extract embedded subtitle.";
      const status = message.includes("not found") ? 404 : message.includes("2 MB") ? 413 : 500;
      res.status(status).json({ error: message });
    }
  });
  app2.delete("/api/subtitles/:infoHash/:fileIndex/embedded", (req, res) => {
    const infoHash = String(req.params.infoHash ?? "").trim();
    const fileIndex = Number.parseInt(String(req.params.fileIndex ?? ""), 10);
    const rawSub = req.query.subtitleIndex;
    const subtitleIndex = rawSub !== void 0 ? Number.parseInt(String(rawSub), 10) : void 0;
    if (!isValidInfoHash(infoHash) || !Number.isInteger(fileIndex) || fileIndex < 0) {
      res.status(400).json({ error: "Invalid embedded subtitle request." });
      return;
    }
    core2.stopLiveEmbeddedSubtitle(
      infoHash,
      fileIndex,
      subtitleIndex !== void 0 && Number.isInteger(subtitleIndex) ? subtitleIndex : void 0
    );
    res.json({ ok: true });
  });
  app2.get("/api/subtitles/:infoHash/:fileIndex/embedded/:subtitleIndex", async (req, res) => {
    const infoHash = String(req.params.infoHash ?? "").trim();
    const fileIndex = Number.parseInt(String(req.params.fileIndex ?? ""), 10);
    const subtitleIndex = Number.parseInt(String(req.params.subtitleIndex ?? ""), 10);
    if (!isValidInfoHash(infoHash) || !Number.isInteger(fileIndex) || fileIndex < 0 || !Number.isInteger(subtitleIndex) || subtitleIndex < 0 || subtitleIndex >= 64) {
      res.status(400).json({ error: "Invalid embedded subtitle request." });
      return;
    }
    try {
      const cached = core2.liveSubtitles.getCached(infoHash, fileIndex, subtitleIndex);
      if (cached) {
        res.setHeader("Content-Type", "text/vtt; charset=utf-8");
        res.setHeader("Cache-Control", "no-store");
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.send(cached.vtt);
        return;
      }
      const summary = core2.engine.getSummary(infoHash);
      const fileInfo = summary?.files[fileIndex];
      if (!summary || !summary.metadataReady || !fileInfo) {
        res.status(404).json({ error: "Video file not found in this torrent." });
        return;
      }
      const localFilePath = core2.engine.getVerifiedCompleteFilePath(infoHash, fileIndex);
      if (!localFilePath) {
        const pct = Math.min(99, Math.round((fileInfo.progress ?? 0) * 100));
        res.status(409).json({
          error: `Embedded subtitles load once this video finishes downloading (${pct}% done). Sidecar files and uploaded .srt/.vtt work immediately.`
        });
        return;
      }
      const probe = await core2.mediaPipeline.probeSource(localFilePath, fileInfo.name, true);
      const track = probe.subtitleTracks?.find((t) => t.index === subtitleIndex);
      if (!track) {
        res.status(404).json({ error: "Embedded subtitle track not found." });
        return;
      }
      if (track.isImageBased) {
        res.status(422).json({
          error: `Image-based subtitles (${track.codec?.toUpperCase() || "PGS/VobSub"}) are not supported as text overlays.`
        });
        return;
      }
      const extracted = await core2.liveSubtitles.extractFromCompletedFile(
        infoHash,
        fileIndex,
        subtitleIndex,
        localFilePath
      );
      res.setHeader("Content-Type", "text/vtt; charset=utf-8");
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.send(extracted.vtt);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Unable to extract embedded subtitle.";
      const status = message.includes("2 MB") ? 413 : 500;
      res.status(status).json({ error: message });
    }
  });
  app2.post("/api/hls/start", async (req, res) => {
    try {
      const infoHash = String(req.body?.infoHash ?? "").trim();
      const fileIndex = Number(req.body?.fileIndex);
      const mode = req.body?.mode === "remux" ? "remux" : "transcode";
      const rawStart = Number(req.body?.startTimeSec ?? 0);
      const startTimeSec = Number.isFinite(rawStart) && rawStart > 0 ? Math.floor(rawStart) : 0;
      const rawAudio = req.body?.audioIndex !== void 0 ? Number(req.body.audioIndex) : NaN;
      let audioStreamIndex = Number.isInteger(rawAudio) && rawAudio >= 0 && rawAudio < 64 ? rawAudio : void 0;
      if (!isValidInfoHash(infoHash) || !Number.isInteger(fileIndex) || fileIndex < 0) {
        res.status(400).json({ error: "Invalid torrent identifier or file index." });
        return;
      }
      const summary = core2.engine.getSummary(infoHash);
      if (!summary || !summary.metadataReady) {
        res.status(404).json({ error: "Torrent metadata is not ready yet." });
        return;
      }
      const fileInfo = summary.files[fileIndex];
      if (!fileInfo) {
        res.status(404).json({ error: "Video file not found in this torrent." });
        return;
      }
      const caps = await core2.mediaPipeline.detectCapabilities();
      if (!caps.ffmpegAvailable) {
        res.status(501).json({
          error: "FFmpeg is not installed on this system. Install FFmpeg to stream non-native video codecs."
        });
        return;
      }
      let copyVideo = mode === "remux" && startTimeSec <= 0;
      const localFilePath = core2.engine.getVerifiedCompleteFilePath(infoHash, fileIndex);
      if (localFilePath && caps.ffprobeAvailable && (copyVideo || audioStreamIndex === void 0)) {
        const quickProbe = await core2.mediaPipeline.probeSource(localFilePath, fileInfo.name, true);
        if (copyVideo && !quickProbe.canRemuxVideo) copyVideo = false;
        if (audioStreamIndex === void 0 && typeof quickProbe.audioStreamIndex === "number") {
          audioStreamIndex = quickProbe.audioStreamIndex;
        }
      }
      const source = localFilePath ? { kind: "file", filePath: localFilePath } : (() => {
        const resStream = core2.engine.getFileReadStream(infoHash, fileIndex);
        return { kind: "stream", stream: resStream.stream };
      })();
      const session2 = await core2.hls.startOrReuseSession({
        infoHash,
        fileIndex,
        mode: copyVideo ? "remux" : "transcode",
        copyVideo,
        startTimeSec: localFilePath ? startTimeSec : 0,
        audioStreamIndex: audioStreamIndex ?? 0,
        source
      });
      res.json(session2);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Unable to start HLS stream.";
      const status = message.includes("superseded") ? 409 : 500;
      res.status(status).json({ error: message });
    }
  });
  app2.get("/api/hls/:sessionId/playlist.m3u8", (req, res) => {
    const sessionId = String(req.params.sessionId ?? "");
    const playlist = core2.hls.getPlaylist(sessionId);
    if (!playlist) {
      res.status(404).end();
      return;
    }
    res.setHeader("Content-Type", "application/vnd.apple.mpegurl; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.send(playlist.content);
  });
  app2.get("/api/hls/:sessionId/:segment", (req, res) => {
    const sessionId = String(req.params.sessionId ?? "");
    const segment = String(req.params.segment ?? "");
    const segPath = core2.hls.getSegmentPath(sessionId, segment);
    if (!segPath) {
      res.status(404).end();
      return;
    }
    res.setHeader("Content-Type", "video/mp2t");
    res.setHeader("Cache-Control", "public, max-age=3600, immutable");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.sendFile(segPath);
  });
  app2.delete("/api/hls/:sessionId", (req, res) => {
    const sessionId = String(req.params.sessionId ?? "");
    core2.hls.destroySession(sessionId);
    res.json({ ok: true });
  });
  app2.get("/api/stream/:infoHash/:fileIndex", async (req, res) => {
    const infoHash = String(req.params.infoHash ?? "").trim();
    const fileIndex = Number.parseInt(String(req.params.fileIndex ?? ""), 10);
    const rawMode = String(req.query.mode ?? "direct");
    const mode = rawMode === "transcode" ? "transcode" : rawMode === "remux" ? "remux" : "direct";
    const startTimeParam = Number.parseFloat(String(req.query.t ?? "0"));
    const startTimeSec = Number.isFinite(startTimeParam) && startTimeParam > 0 ? startTimeParam : 0;
    const rawAudioParam = req.query.audio !== void 0 ? Number.parseInt(String(req.query.audio), 10) : NaN;
    let audioStreamIndex = Number.isInteger(rawAudioParam) && rawAudioParam >= 0 && rawAudioParam < 64 ? rawAudioParam : void 0;
    if (!isValidInfoHash(infoHash) || !Number.isInteger(fileIndex) || fileIndex < 0) {
      res.status(400).json({ error: "Invalid torrent identifier or file index." });
      return;
    }
    try {
      const summary = core2.engine.getSummary(infoHash);
      if (!summary || !summary.metadataReady) {
        res.status(404).json({ error: "Torrent metadata is not ready yet." });
        return;
      }
      const fileInfo = summary.files[fileIndex];
      if (!fileInfo) {
        res.status(404).json({ error: "Video file not found in this torrent." });
        return;
      }
      const totalLength = fileInfo.length;
      const mimeType = getVideoMimeType(fileInfo.name);
      if (req.method === "HEAD") {
        res.setHeader("Accept-Ranges", mode === "direct" ? "bytes" : "none");
        res.setHeader("Content-Type", mode === "direct" ? mimeType : "video/mp4");
        if (mode === "direct") {
          res.setHeader("Content-Length", String(totalLength));
        }
        res.status(200).end();
        return;
      }
      if (mode === "remux" || mode === "transcode") {
        const caps = await core2.mediaPipeline.detectCapabilities();
        if (!caps.ffmpegAvailable) {
          res.status(501).json({
            error: "FFmpeg is not installed on this system. Install FFmpeg to stream non-native video codecs."
          });
          return;
        }
        let copyVideo = mode === "remux" && startTimeSec <= 0;
        const localFilePath = core2.engine.getVerifiedCompleteFilePath(infoHash, fileIndex);
        if (localFilePath && caps.ffprobeAvailable && (copyVideo || audioStreamIndex === void 0)) {
          const quickProbe = await core2.mediaPipeline.probeSource(localFilePath, fileInfo.name, true);
          if (copyVideo && !quickProbe.canRemuxVideo) {
            copyVideo = false;
          }
          if (audioStreamIndex === void 0 && typeof quickProbe.audioStreamIndex === "number") {
            audioStreamIndex = quickProbe.audioStreamIndex;
          }
        }
        let inputStream = null;
        const source = localFilePath ? { kind: "file", filePath: localFilePath } : (() => {
          const resStream = core2.engine.getFileReadStream(infoHash, fileIndex);
          inputStream = resStream.stream;
          return { kind: "stream", stream: resStream.stream };
        })();
        const { process: ffProc, output } = core2.mediaPipeline.createFragmentedMp4Stream(source, {
          copyVideo,
          startTimeSec: localFilePath ? startTimeSec : 0,
          audioStreamIndex: audioStreamIndex ?? 0
        });
        res.writeHead(200, {
          "Content-Type": "video/mp4",
          "Transfer-Encoding": "chunked",
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff"
        });
        let closed = false;
        const cleanup2 = () => {
          if (closed) return;
          closed = true;
          if (inputStream) {
            inputStream.destroy();
            inputStream = null;
          }
          if (!ffProc.killed) {
            ffProc.kill("SIGKILL");
          }
        };
        res.on("close", cleanup2);
        res.on("error", cleanup2);
        output.on("error", cleanup2);
        output.pipe(res);
        return;
      }
      const rangeHeader = req.headers.range;
      res.setHeader("Accept-Ranges", "bytes");
      res.setHeader("Content-Type", mimeType);
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("X-Content-Type-Options", "nosniff");
      if (!rangeHeader) {
        const { stream: stream2 } = core2.engine.getFileReadStream(infoHash, fileIndex, {
          start: 0,
          end: Math.max(0, totalLength - 1)
        });
        res.writeHead(200, { "Content-Length": String(totalLength) });
        const cleanup2 = () => stream2.destroy();
        res.on("close", cleanup2);
        stream2.on("error", () => {
          if (!res.headersSent) res.status(500).end();
          else res.end();
        });
        stream2.pipe(res);
        return;
      }
      const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
      if (!match) {
        res.status(416).setHeader("Content-Range", `bytes */${totalLength}`).end();
        return;
      }
      const startStr = match[1];
      const endStr = match[2];
      let start;
      let end;
      if (startStr === "" && endStr !== "") {
        const suffixLength = Number.parseInt(endStr, 10);
        start = Math.max(0, totalLength - suffixLength);
        end = totalLength - 1;
      } else {
        start = startStr ? Number.parseInt(startStr, 10) : 0;
        const maxChunk = 4 * 1024 * 1024;
        end = endStr ? Number.parseInt(endStr, 10) : Math.min(totalLength - 1, start + maxChunk - 1);
      }
      if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end < start || start >= totalLength) {
        res.status(416).setHeader("Content-Range", `bytes */${totalLength}`).end();
        return;
      }
      end = Math.min(end, totalLength - 1);
      const chunkLength = end - start + 1;
      const { stream } = core2.engine.getFileReadStream(infoHash, fileIndex, { start, end });
      res.writeHead(206, {
        "Content-Range": `bytes ${start}-${end}/${totalLength}`,
        "Content-Length": String(chunkLength)
      });
      const cleanup = () => stream.destroy();
      res.on("close", cleanup);
      stream.on("error", () => {
        if (!res.headersSent) res.status(500).end();
        else res.end();
      });
      stream.pipe(res);
    } catch (err) {
      if (!res.headersSent) {
        const message = err instanceof Error ? err.message : "Unable to stream video.";
        res.status(500).json({ error: message });
      } else {
        res.end();
      }
    }
  });
  app2.get("/api/stream/:infoHash/:fileIndex/probe", async (req, res) => {
    const infoHash = String(req.params.infoHash ?? "").trim();
    const fileIndex = Number.parseInt(String(req.params.fileIndex ?? ""), 10);
    if (!isValidInfoHash(infoHash) || !Number.isInteger(fileIndex) || fileIndex < 0) {
      res.status(400).json({ error: "Invalid torrent identifier or file index." });
      return;
    }
    try {
      const summary = core2.engine.getSummary(infoHash);
      if (!summary || !summary.metadataReady) {
        res.status(404).json({ error: "Torrent metadata is not ready yet." });
        return;
      }
      const fileInfo = summary.files[fileIndex];
      if (!fileInfo) {
        res.status(404).json({ error: "Video file not found in this torrent." });
        return;
      }
      const localFilePath = core2.engine.getVerifiedCompleteFilePath(infoHash, fileIndex);
      if (localFilePath) {
        const probe2 = await core2.mediaPipeline.probeSource(localFilePath, fileInfo.name, true);
        res.json(probe2);
        return;
      }
      const localBaseUrl = getLocalBaseUrl(req);
      const probe = await core2.mediaPipeline.probeSource(
        `${localBaseUrl}/api/stream/${encodeURIComponent(infoHash)}/${fileIndex}`,
        fileInfo.name,
        false
      );
      res.json(probe);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Media probe failed.";
      res.status(500).json({ error: message });
    }
  });
}

// src/main/main.ts
var __filename = fileURLToPath(import.meta.url);
var __dirname = path6.dirname(__filename);
var mainWindow = null;
var core = null;
var mediaServer = null;
var mediaPort = 0;
function startLocalMediaServer(streamioCore) {
  return new Promise((resolve, reject) => {
    const serverApp = express();
    serverApp.disable("x-powered-by");
    serverApp.use((req, res, next) => {
      if (req.headers.origin === "null") {
        res.setHeader("Access-Control-Allow-Origin", "null");
        res.setHeader("Vary", "Origin");
        res.setHeader("Access-Control-Allow-Methods", "GET, HEAD, POST, DELETE, OPTIONS");
        res.setHeader("Access-Control-Allow-Headers", "Range, Content-Type");
        res.setHeader("Access-Control-Expose-Headers", "Content-Range, Accept-Ranges, Content-Length");
        if (req.method === "OPTIONS") {
          res.status(204).end();
          return;
        }
      }
      next();
    });
    registerStreamRoutes(serverApp, streamioCore, () => `http://127.0.0.1:${mediaPort}`);
    const srv = serverApp.listen(0, "127.0.0.1", () => {
      const address = srv.address();
      if (address && typeof address === "object") {
        mediaPort = address.port;
        mediaServer = srv;
        resolve(mediaPort);
      } else {
        reject(new Error("Failed to bind local media server port."));
      }
    });
    srv.on("error", reject);
  });
}
function registerIpcHandlers(streamioCore) {
  ipcMain.handle("streamio:getSnapshot", () => streamioCore.getSnapshot());
  ipcMain.handle("streamio:addMagnet", (_evt, req) => {
    if (!req || typeof req.magnetURI !== "string") {
      throw new Error("Invalid magnet request.");
    }
    return streamioCore.addMagnet(req);
  });
  ipcMain.handle("streamio:importTorrentBuffer", (_evt, payload) => {
    if (!payload?.buffer || payload.buffer.byteLength > MAX_TORRENT_FILE_BYTES) {
      throw new Error("Torrent file is invalid or exceeds the 5 MB size limit.");
    }
    return streamioCore.addTorrentBuffer(Buffer.from(payload.buffer), payload.saveMode);
  });
  ipcMain.handle("streamio:pickTorrentFile", async () => {
    if (!mainWindow) return { canceled: true };
    const result = await dialog.showOpenDialog(mainWindow, {
      title: "Import Torrent File",
      properties: ["openFile"],
      filters: [{ name: "BitTorrent Files", extensions: ["torrent"] }]
    });
    if (result.canceled || !result.filePaths[0]) return { canceled: true };
    const filePath = result.filePaths[0];
    const stat = fs5.statSync(filePath);
    if (stat.size > MAX_TORRENT_FILE_BYTES) {
      throw new Error("The selected .torrent file is larger than 5 MB and cannot be imported.");
    }
    const buffer = fs5.readFileSync(filePath);
    const torrent = await streamioCore.addTorrentBuffer(buffer);
    return { canceled: false, torrent };
  });
  ipcMain.handle("streamio:pickDownloadFolder", async () => {
    if (!mainWindow) return { canceled: true };
    const result = await dialog.showOpenDialog(mainWindow, {
      title: "Select Cache & Download Folder",
      properties: ["openDirectory", "createDirectory"]
    });
    if (result.canceled || !result.filePaths[0]) return { canceled: true };
    return { canceled: false, path: result.filePaths[0] };
  });
  ipcMain.handle("streamio:selectFile", (_evt, infoHash, fileIndex) => {
    if (!isValidInfoHash(infoHash) || !isValidFileIndex(fileIndex)) {
      throw new Error("Invalid file selection.");
    }
    return streamioCore.selectFile(infoHash, fileIndex);
  });
  ipcMain.handle("streamio:pauseTorrent", (_evt, infoHash) => {
    if (!isValidInfoHash(infoHash)) throw new Error("Invalid torrent identifier.");
    return streamioCore.pauseTorrent(infoHash);
  });
  ipcMain.handle("streamio:resumeTorrent", (_evt, infoHash) => {
    if (!isValidInfoHash(infoHash)) throw new Error("Invalid torrent identifier.");
    return streamioCore.resumeTorrent(infoHash);
  });
  ipcMain.handle("streamio:removeTorrent", (_evt, infoHash, deleteData) => {
    if (!isValidInfoHash(infoHash)) throw new Error("Invalid torrent identifier.");
    return streamioCore.removeTorrent(infoHash, Boolean(deleteData));
  });
  ipcMain.handle("streamio:notifySeek", (_evt, infoHash, fileIndex, byteOffset) => {
    if (!isValidInfoHash(infoHash) || !isValidFileIndex(fileIndex) || !Number.isFinite(byteOffset)) return;
    streamioCore.notifySeek(infoHash, fileIndex, Math.max(0, byteOffset));
  });
  ipcMain.handle(
    "streamio:getStreamUrl",
    (_evt, infoHash, fileIndex, mode, startTimeSec, audioIndex) => {
      if (!isValidInfoHash(infoHash) || !isValidFileIndex(fileIndex)) {
        throw new Error("Invalid stream request.");
      }
      const params = new URLSearchParams();
      if (mode === "remux" || mode === "transcode") params.set("mode", mode);
      if (typeof startTimeSec === "number" && Number.isFinite(startTimeSec) && startTimeSec > 0) {
        params.set("t", String(Math.floor(startTimeSec)));
      }
      if (typeof audioIndex === "number" && Number.isInteger(audioIndex) && audioIndex >= 0) {
        params.set("audio", String(audioIndex));
      }
      const qs = params.toString();
      return `http://127.0.0.1:${mediaPort}/api/stream/${encodeURIComponent(infoHash)}/${fileIndex}${qs ? `?${qs}` : ""}`;
    }
  );
  ipcMain.handle(
    "streamio:startHlsSession",
    async (_evt, infoHash, fileIndex, mode, startTimeSec, audioIndex) => {
      if (!isValidInfoHash(infoHash) || !isValidFileIndex(fileIndex)) {
        throw new Error("Invalid HLS stream request.");
      }
      const summary = streamioCore.engine.getSummary(infoHash);
      const fileInfo = summary?.files[fileIndex];
      if (!summary || !summary.metadataReady || !fileInfo) {
        throw new Error("Video file is not ready yet.");
      }
      const caps = await streamioCore.mediaPipeline.detectCapabilities();
      if (!caps.ffmpegAvailable) {
        throw new Error("FFmpeg is not installed on this system.");
      }
      const safeStart = typeof startTimeSec === "number" && Number.isFinite(startTimeSec) && startTimeSec > 0 ? Math.floor(startTimeSec) : 0;
      let copyVideo = mode === "remux" && safeStart <= 0;
      let audioStreamIndex = typeof audioIndex === "number" && Number.isInteger(audioIndex) && audioIndex >= 0 ? audioIndex : void 0;
      const localFilePath = streamioCore.engine.getVerifiedCompleteFilePath(infoHash, fileIndex);
      if (localFilePath && caps.ffprobeAvailable && (copyVideo || audioStreamIndex === void 0)) {
        const quickProbe = await streamioCore.mediaPipeline.probeSource(localFilePath, fileInfo.name, true);
        if (copyVideo && !quickProbe.canRemuxVideo) copyVideo = false;
        if (audioStreamIndex === void 0 && typeof quickProbe.audioStreamIndex === "number") {
          audioStreamIndex = quickProbe.audioStreamIndex;
        }
      }
      const source = localFilePath ? { kind: "file", filePath: localFilePath } : (() => {
        const resStream = streamioCore.engine.getFileReadStream(infoHash, fileIndex);
        return { kind: "stream", stream: resStream.stream };
      })();
      return streamioCore.hls.startOrReuseSession({
        infoHash,
        fileIndex,
        mode: copyVideo ? "remux" : "transcode",
        copyVideo,
        startTimeSec: localFilePath ? safeStart : 0,
        audioStreamIndex: audioStreamIndex ?? 0,
        source,
        urlPrefix: `http://127.0.0.1:${mediaPort}`
      });
    }
  );
  ipcMain.handle("streamio:stopHlsSession", (_evt, sessionId) => {
    if (typeof sessionId === "string") {
      streamioCore.hls.destroySession(sessionId);
    }
  });
  ipcMain.handle("streamio:getTorrentSubtitle", async (_evt, infoHash, fileIndex) => {
    if (!isValidInfoHash(infoHash) || !isValidFileIndex(fileIndex)) {
      throw new Error("Invalid subtitle request.");
    }
    return streamioCore.engine.readSubtitleFileAsVtt(infoHash, fileIndex);
  });
  ipcMain.handle(
    "streamio:getEmbeddedSubtitle",
    async (_evt, infoHash, fileIndex, subtitleIndex) => {
      if (!isValidInfoHash(infoHash) || !isValidFileIndex(fileIndex) || !Number.isInteger(subtitleIndex) || subtitleIndex < 0 || subtitleIndex >= 64) {
        throw new Error("Invalid embedded subtitle request.");
      }
      const summary = streamioCore.engine.getSummary(infoHash);
      const fileInfo = summary?.files[fileIndex];
      if (!summary || !summary.metadataReady || !fileInfo) {
        throw new Error("Video file not found in this torrent.");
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
      if (!track) throw new Error("Embedded subtitle track not found.");
      if (track.isImageBased) {
        throw new Error(
          `Image-based subtitles (${track.codec?.toUpperCase() || "PGS/VobSub"}) are not supported as text overlays.`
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
    "streamio:getLiveEmbeddedSubtitle",
    async (_evt, infoHash, fileIndex, subtitleIndex) => {
      if (!isValidInfoHash(infoHash) || !isValidFileIndex(fileIndex) || !Number.isInteger(subtitleIndex) || subtitleIndex < 0 || subtitleIndex >= 64) {
        throw new Error("Invalid embedded subtitle request.");
      }
      return streamioCore.getEmbeddedSubtitleLive(infoHash, fileIndex, subtitleIndex);
    }
  );
  ipcMain.handle(
    "streamio:stopLiveEmbeddedSubtitle",
    (_evt, infoHash, fileIndex, subtitleIndex) => {
      if (!isValidInfoHash(infoHash) || !isValidFileIndex(fileIndex)) return;
      const safeSub = subtitleIndex !== void 0 && Number.isInteger(subtitleIndex) && subtitleIndex >= 0 && subtitleIndex < 64 ? subtitleIndex : void 0;
      streamioCore.stopLiveEmbeddedSubtitle(infoHash, fileIndex, safeSub);
    }
  );
  ipcMain.handle("streamio:probeMedia", async (_evt, infoHash, fileIndex) => {
    if (!isValidInfoHash(infoHash) || !isValidFileIndex(fileIndex)) {
      throw new Error("Invalid media probe request.");
    }
    const summary = streamioCore.engine.getSummary(infoHash);
    const fileInfo = summary?.files[fileIndex];
    if (!summary || !fileInfo) throw new Error("Video file not found.");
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
  ipcMain.handle("streamio:updateLibraryProgress", (_evt, req) => {
    if (!req || !isValidInfoHash(req.infoHash) || !isValidFileIndex(req.fileIndex)) {
      throw new Error("Invalid progress update.");
    }
    return streamioCore.updateLibraryProgress(req);
  });
  ipcMain.handle("streamio:removeLibraryEntry", (_evt, infoHash, fileIndex) => {
    if (!isValidInfoHash(infoHash)) throw new Error("Invalid library identifier.");
    streamioCore.removeLibraryEntry(infoHash, fileIndex);
  });
  ipcMain.handle("streamio:updateSettings", (_evt, partial) => {
    if (!partial || typeof partial !== "object") throw new Error("Invalid settings payload.");
    return streamioCore.updateSettings(partial);
  });
  ipcMain.handle("streamio:clearCache", () => streamioCore.clearCache());
}
async function createWindow() {
  const windowIconPath = path6.join(app.getAppPath(), "build", "icon.png");
  mainWindow = new BrowserWindow({
    width: 1380,
    height: 860,
    minWidth: 1024,
    minHeight: 680,
    backgroundColor: "#0B0C0F",
    title: "CineFlow",
    ...fs5.existsSync(windowIconPath) ? { icon: windowIconPath } : {},
    titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "default",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path6.join(__dirname, "../preload/preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true
    }
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeHttpUrl(url)) {
      shell.openExternal(url);
    }
    return { action: "deny" };
  });
  const devUrl = process.env.VITE_DEV_SERVER_URL;
  const isDevLoad = Boolean(devUrl && isSafeHttpUrl(devUrl));
  const indexHtmlPath = path6.join(app.getAppPath(), "dist", "index.html");
  mainWindow.webContents.on("will-navigate", (event, targetUrl) => {
    if (isDevLoad && devUrl) {
      try {
        if (new URL(targetUrl).origin === new URL(devUrl).origin) return;
      } catch {
      }
    } else {
      try {
        const target = new URL(targetUrl);
        if (target.protocol === "file:" && path6.resolve(fileURLToPath(target)) === path6.resolve(indexHtmlPath)) {
          return;
        }
      } catch {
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
  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}
app.whenReady().then(async () => {
  const userDataDir = app.getPath("userData");
  const cacheBaseDir = path6.join(app.getPath("temp"), "streamio-storage");
  core = new StreamioCore({
    dataDir: userDataDir,
    defaultDownloadPath: cacheBaseDir,
    runtime: "electron"
  });
  await startLocalMediaServer(core);
  registerIpcHandlers(core);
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
    "frame-ancestors 'none'"
  ].join("; ");
  session.defaultSession.webRequest.onHeadersReceived({ urls: ["file://*/*"] }, (details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders ?? {},
        "Content-Security-Policy": [csp]
      }
    });
  });
  core.on("snapshot", (snapshot) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("streamio:snapshot", snapshot);
    }
  });
  await createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
app.on("before-quit", async () => {
  if (mediaServer) {
    mediaServer.close();
    mediaServer = null;
  }
  if (core) {
    await core.shutdown();
    core = null;
  }
});
