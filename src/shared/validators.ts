import type { PlaybackCompatibility } from './types.js';

export const VIDEO_EXTENSIONS = new Set([
  '.mp4',
  '.m4v',
  '.webm',
  '.ogv',
  '.ogg',
  '.mkv',
  '.avi',
  '.mov',
  '.wmv',
  '.flv',
  '.ts',
  '.m2ts',
  '.mpg',
  '.mpeg',
  '.3gp',
]);

export const SUBTITLE_EXTENSIONS = new Set(['.srt', '.vtt', '.ass', '.ssa']);

const NATIVE_VIDEO_EXTENSIONS = new Set(['.mp4', '.m4v', '.webm', '.ogv', '.ogg']);
const REMUX_OR_TRANSCODE_EXTENSIONS = new Set(['.mkv', '.mov', '.avi', '.wmv', '.flv', '.ts', '.m2ts', '.mpg', '.mpeg', '.3gp']);

const MIME_BY_EXT: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.ogv': 'video/ogg',
  '.ogg': 'video/ogg',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
  '.mov': 'video/quicktime',
  '.wmv': 'video/x-ms-wmv',
  '.flv': 'video/x-flv',
  '.ts': 'video/mp2t',
  '.m2ts': 'video/mp2t',
  '.mpg': 'video/mpeg',
  '.mpeg': 'video/mpeg',
  '.3gp': 'video/3gpp',
};

const INFO_HASH_REGEX = /^[a-fA-F0-9]{40}$|^[a-zA-Z2-7]{32}$/;
const HEX_INFO_HASH_REGEX = /^[a-fA-F0-9]{40}$/;

export function getFileExtension(filename: string): string {
  const clean = filename.split(/[?#]/)[0] ?? '';
  const dotIdx = clean.lastIndexOf('.');
  if (dotIdx === -1 || dotIdx === clean.length - 1) return '';
  return clean.slice(dotIdx).toLowerCase();
}

export function isVideoFilename(filename: string): boolean {
  return VIDEO_EXTENSIONS.has(getFileExtension(filename));
}

export function isSubtitleFilename(filename: string): boolean {
  return SUBTITLE_EXTENSIONS.has(getFileExtension(filename));
}

export function getVideoMimeType(filename: string): string {
  const ext = getFileExtension(filename);
  return MIME_BY_EXT[ext] ?? 'application/octet-stream';
}

export function getPlaybackCompatibility(filename: string): PlaybackCompatibility {
  const ext = getFileExtension(filename);
  if (!VIDEO_EXTENSIONS.has(ext)) return 'unsupported';
  if (NATIVE_VIDEO_EXTENSIONS.has(ext)) return 'native';
  if (ext === '.mkv' || ext === '.mov') return 'remux';
  if (REMUX_OR_TRANSCODE_EXTENSIONS.has(ext)) return 'transcode';
  return 'unsupported';
}

export interface MagnetValidationResult {
  valid: boolean;
  error?: string;
  normalizedMagnet?: string;
  infoHash?: string;
  displayName?: string;
}

export function validateMagnetURI(raw: string): MagnetValidationResult {
  if (typeof raw !== 'string') {
    return { valid: false, error: 'Please enter a valid BitTorrent magnet link.' };
  }

  const trimmed = raw.trim();
  if (!trimmed) {
    return { valid: false, error: 'Paste a magnet link starting with "magnet:?xt=urn:btih:" to start streaming.' };
  }

  if (trimmed.length > 16384) {
    return { valid: false, error: 'This magnet link is unusually long and cannot be processed.' };
  }

  if (!trimmed.toLowerCase().startsWith('magnet:?')) {
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
      return {
        valid: false,
        error: 'Direct web URLs are not supported. Paste a BitTorrent magnet link or import a .torrent file instead.',
      };
    }
    if (trimmed.toLowerCase().endsWith('.torrent')) {
      return {
        valid: false,
        error: 'Use the Import .torrent button to load local torrent files from your computer.',
      };
    }
    return {
      valid: false,
      error: 'Invalid magnet link format. Magnet links must begin with "magnet:?".',
    };
  }

  const queryString = trimmed.slice('magnet:?'.length);
  const params = new URLSearchParams(queryString);
  const xtValues = params.getAll('xt');

  const btih = xtValues.find((v) => v.toLowerCase().startsWith('urn:btih:'));
  const btmh = xtValues.find((v) => v.toLowerCase().startsWith('urn:btmh:'));

  if (!btih && !btmh) {
    return {
      valid: false,
      error: 'This magnet link is missing a BitTorrent info hash (xt=urn:btih:...).',
    };
  }

  if (btih) {
    const hash = btih.slice('urn:btih:'.length).trim();
    if (!INFO_HASH_REGEX.test(hash)) {
      return {
        valid: false,
        error: 'The info hash in this magnet link is invalid. It should be 40 hex characters or 32 base32 characters.',
      };
    }
    const displayName = params.get('dn') ?? undefined;
    return {
      valid: true,
      normalizedMagnet: trimmed,
      infoHash: HEX_INFO_HASH_REGEX.test(hash) ? hash.toLowerCase() : hash.toUpperCase(),
      displayName,
    };
  }

  return {
    valid: false,
    error: 'BitTorrent v2-only magnet links (urn:btmh:) are not yet supported. Use a magnet link with urn:btih: or import the .torrent file.',
  };
}

export function isValidInfoHash(hash: string): boolean {
  return typeof hash === 'string' && INFO_HASH_REGEX.test(hash.trim());
}

export function isValidFileIndex(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < 100000;
}

export function sanitizeDisplayName(name: string): string {
  // Strip control characters and keep filenames legible
  return name.replace(/[\u0000-\u001F\u007F]/g, '').trim() || 'Untitled Torrent';
}

export function isSafeHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export const MAX_TORRENT_FILE_BYTES = 5 * 1024 * 1024; // 5 MB max for .torrent metadata file
