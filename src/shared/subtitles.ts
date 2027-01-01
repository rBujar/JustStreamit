export interface SubtitleCue {
  startSec: number;
  endSec: number;
  text: string;
}

export const MAX_SUBTITLE_FILE_BYTES = 2 * 1024 * 1024; // 2 MB cap for subtitle files

const IMAGE_SUBTITLE_CODECS = new Set([
  'hdmv_pgs_subtitle',
  'dvd_subtitle',
  'dvb_subtitle',
  'dvb_teletext',
  'xsub',
  'pgssub',
  'vobsub',
  'pgs',
  'dvdsub',
  'dvbsub',
]);

export function isImageSubtitleCodec(codec: string | null | undefined): boolean {
  if (!codec) return false;
  const lower = codec.toLowerCase().trim();
  return IMAGE_SUBTITLE_CODECS.has(lower) || lower.includes('pgs') || lower.includes('dvd_sub') || lower.includes('dvb_sub');
}

function stripBomAndNormalizeNewlines(raw: string): string {
  return raw.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

/**
 * Decodes subtitle bytes cleanly across UTF-16 LE/BE, UTF-8, and Windows-1252 / Latin-1
 * so accented European characters (é, ñ, č, š, ž, etc.) never turn into replacement symbols.
 */
export function decodeSubtitleBytes(bytes: Uint8Array): string {
  if (bytes.length >= 2) {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) {
      return new TextDecoder('utf-16le').decode(bytes.subarray(2));
    }
    if (bytes[0] === 0xfe && bytes[1] === 0xff) {
      return new TextDecoder('utf-16be').decode(bytes.subarray(2));
    }
  }
  const sliced =
    bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
      ? bytes.subarray(3)
      : bytes;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(sliced);
  } catch {
    try {
      return new TextDecoder('windows-1252').decode(sliced);
    } catch {
      return new TextDecoder('latin1').decode(sliced);
    }
  }
}

function decodeBasicEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&amp;/gi, '&');
}

function sanitizeCueText(raw: string): string {
  return decodeBasicEntities(
    raw
      // Remove ASS/SSA override blocks like {\pos(100,200)} or {\an8}
      .replace(/\{[^}]*\}/g, '')
      // Convert ASS explicit line breaks
      .replace(/\\[Nn]/g, '\n')
      .replace(/\\h/g, ' ')
      // Strip script/style blocks including contents, then any remaining HTML/VTT inline tags
      .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
      .replace(/<\/?[a-zA-Z][^>]*>/g, '')
  )
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter((line) => line.length > 0)
    .join('\n')
    .trim();
}

function parseTimestampSec(raw: string): number | null {
  const cleaned = raw.trim().replace(',', '.');
  const match = /^(?:(\d+):)?(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?$/.exec(cleaned);
  if (!match) return null;
  const hours = match[1] ? Number.parseInt(match[1], 10) : 0;
  const minutes = Number.parseInt(match[2]!, 10);
  const seconds = Number.parseInt(match[3]!, 10);
  const msRaw = match[4] ?? '0';
  const ms = Number.parseInt(msRaw.padEnd(3, '0').slice(0, 3), 10);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes) || !Number.isFinite(seconds) || !Number.isFinite(ms)) {
    return null;
  }
  return hours * 3600 + minutes * 60 + seconds + ms / 1000;
}

function formatVttTimestamp(seconds: number): string {
  const totalMs = Math.max(0, Math.round(seconds * 1000));
  const h = Math.floor(totalMs / 3600000);
  const m = Math.floor((totalMs % 3600000) / 60000);
  const s = Math.floor((totalMs % 60000) / 1000);
  const ms = totalMs % 1000;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}

function parseAssToCues(text: string): SubtitleCue[] {
  const lines = text.split('\n');
  let inEvents = false;
  let startIdx = 1;
  let endIdx = 2;
  let textIdx = 9;
  let maxCols = 10;
  const cues: SubtitleCue[] = [];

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
      const cols = line
        .slice(7)
        .split(',')
        .map((c) => c.trim().toLowerCase());
      const s = cols.indexOf('start');
      const e = cols.indexOf('end');
      const t = cols.indexOf('text');
      if (s !== -1) startIdx = s;
      if (e !== -1) endIdx = e;
      if (t !== -1) textIdx = t;
      maxCols = cols.length;
      continue;
    }

    if (/^dialogue:/i.test(line)) {
      const payload = line.slice(9).trim();
      // Split only up to the Text column so commas inside dialogue text remain intact
      const parts: string[] = [];
      let cursor = 0;
      for (let i = 0; i < Math.min(textIdx, maxCols - 1); i++) {
        const comma = payload.indexOf(',', cursor);
        if (comma === -1) break;
        parts.push(payload.slice(cursor, comma).trim());
        cursor = comma + 1;
      }
      parts.push(payload.slice(cursor));
      const startSec = parseTimestampSec(parts[startIdx] ?? '');
      const endSec = parseTimestampSec(parts[endIdx] ?? '');
      const cueText = sanitizeCueText(parts[textIdx] ?? '');
      if (startSec !== null && endSec !== null && endSec > startSec && cueText) {
        cues.push({ startSec, endSec, text: cueText });
      }
    }
  }

  cues.sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec);
  return cues;
}

const TIMING_ARROW_REGEX =
  /^\s*(?:(?:\d+:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?)\s*-->\s*(?:(?:\d+:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?)/;

function parseVttOrSrtToCues(text: string): SubtitleCue[] {
  const lines = text.split('\n');
  const cues: SubtitleCue[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = (lines[i] ?? '').trim();

    // Skip WebVTT metadata / comment blocks until the next blank line
    // (require whitespace or end-of-line so cue identifiers like "NOTES" are kept).
    if (/^(?:WEBVTT|NOTE|STYLE|REGION)(?:\s|$)/.test(line)) {
      i++;
      while (i < lines.length && (lines[i] ?? '').trim() !== '') {
        i++;
      }
      continue;
    }

    if (!TIMING_ARROW_REGEX.test(line)) {
      i++;
      continue;
    }

    const arrowParts = line.split('-->');
    const startSec = parseTimestampSec(arrowParts[0] ?? '');
    const endToken = (arrowParts[1] ?? '').trim().split(/\s+/)[0] ?? '';
    const endSec = parseTimestampSec(endToken);
    i++;

    const textLines: string[] = [];
    while (i < lines.length) {
      const current = (lines[i] ?? '').trim();
      if (current === '') {
        i++;
        break;
      }
      // Handle malformed SRTs missing a blank line before the next cue
      if (TIMING_ARROW_REGEX.test(current)) {
        break;
      }
      if (/^\d+$/.test(current) && i + 1 < lines.length && TIMING_ARROW_REGEX.test((lines[i + 1] ?? '').trim())) {
        i++;
        break;
      }
      textLines.push(lines[i]!);
      i++;
    }

    if (startSec === null || endSec === null || endSec <= startSec) continue;
    const body = sanitizeCueText(textLines.join('\n'));
    if (!body) continue;

    cues.push({ startSec, endSec, text: body });
  }

  cues.sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec);
  return cues;
}

/**
 * Parses SRT, WebVTT, ASS, or SSA content into sanitized plain-text cues ordered by start time.
 */
export function parseSubtitleCues(raw: string, extOrFormat?: string): SubtitleCue[] {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  const normalized = stripBomAndNormalizeNewlines(raw);
  const fmt = (extOrFormat ?? '').toLowerCase().replace(/^\./, '').trim();

  if (fmt === 'ass' || fmt === 'ssa' || (!fmt && /^\[script info\]/im.test(normalized) && /^dialogue:/im.test(normalized))) {
    return parseAssToCues(normalized);
  }

  return parseVttOrSrtToCues(normalized);
}

/**
 * Converts SRT, WebVTT, ASS, or SSA subtitle content into clean normalized WebVTT text.
 */
export function normalizeToWebVtt(raw: string, extOrFormat?: string): string {
  const cues = parseSubtitleCues(raw, extOrFormat);
  if (cues.length === 0) return 'WEBVTT\n';
  const body = cues
    .map((cue) => `${formatVttTimestamp(cue.startSec)} --> ${formatVttTimestamp(cue.endSec)}\n${cue.text}`)
    .join('\n\n');
  return `WEBVTT\n\n${body}\n`;
}

/**
 * Returns all cues active at the given playback timestamp (capped at 3 simultaneous lines blocks).
 */
export function findActiveCues(cues: SubtitleCue[], timeSec: number): SubtitleCue[] {
  if (cues.length === 0 || !Number.isFinite(timeSec)) return [];

  // Binary search for the first cue that starts after timeSec
  let lo = 0;
  let hi = cues.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (cues[mid]!.startSec <= timeSec) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }

  // Scan backward to catch overlapping cues that started earlier but still end after timeSec
  const active: SubtitleCue[] = [];
  const scanFloor = Math.max(0, lo - 120);
  for (let i = scanFloor; i < lo; i++) {
    const cue = cues[i]!;
    if (cue.startSec <= timeSec && cue.endSec >= timeSec) {
      active.push(cue);
      if (active.length >= 3) break;
    }
  }
  return active;
}

export function formatSubtitleOffset(offsetSec: number): string {
  const rounded = Math.round(offsetSec * 10) / 10;
  if (Object.is(rounded, -0) || rounded === 0) return '0.0s';
  return `${rounded > 0 ? '+' : ''}${rounded.toFixed(1)}s`;
}

/**
 * Infers a clean human-readable language or label from a sidecar subtitle filename.
 */
export function inferSubtitleLabel(filename: string, index: number): { label: string; language: string | null } {
  const withoutExt = filename.replace(/\.[^.]+$/, '');
  const tokens = withoutExt.split(/[._\-()[\]\s]+/).filter(Boolean);
  const last = tokens[tokens.length - 1]?.toLowerCase() ?? '';
  const langMap: Record<string, string> = {
    en: 'English',
    eng: 'English',
    english: 'English',
    es: 'Spanish',
    spa: 'Spanish',
    spanish: 'Spanish',
    fr: 'French',
    fre: 'French',
    fra: 'French',
    french: 'French',
    de: 'German',
    ger: 'German',
    deu: 'German',
    german: 'German',
    it: 'Italian',
    ita: 'Italian',
    italian: 'Italian',
    pt: 'Portuguese',
    por: 'Portuguese',
    portuguese: 'Portuguese',
    ja: 'Japanese',
    jpn: 'Japanese',
    japanese: 'Japanese',
    ko: 'Korean',
    kor: 'Korean',
    korean: 'Korean',
    zh: 'Chinese',
    chi: 'Chinese',
    zho: 'Chinese',
    chinese: 'Chinese',
    ru: 'Russian',
    rus: 'Russian',
    russian: 'Russian',
    ar: 'Arabic',
    ara: 'Arabic',
    arabic: 'Arabic',
    nl: 'Dutch',
    dut: 'Dutch',
    nld: 'Dutch',
    dutch: 'Dutch',
    pl: 'Polish',
    pol: 'Polish',
    polish: 'Polish',
    sv: 'Swedish',
    swe: 'Swedish',
    swedish: 'Swedish',
    tr: 'Turkish',
    tur: 'Turkish',
    turkish: 'Turkish',
    sl: 'Slovenian',
    slv: 'Slovenian',
    slovenian: 'Slovenian',
    hr: 'Croatian',
    hrv: 'Croatian',
    croatian: 'Croatian',
    sr: 'Serbian',
    srp: 'Serbian',
    serbian: 'Serbian',
  };
  if (langMap[last]) {
    return { label: langMap[last]!, language: last };
  }
  const cleanName = withoutExt.replace(/[._]/g, ' ').trim();
  return { label: cleanName || `Subtitle ${index + 1}`, language: null };
}
