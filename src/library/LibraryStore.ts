import fs from 'node:fs';
import path from 'node:path';
import type { LibraryEntry, UpdateProgressRequest } from '../shared/types.js';
import { getFileExtension, sanitizeDisplayName } from '../shared/validators.js';

export class LibraryStore {
  private readonly filePath: string;
  private entries: LibraryEntry[] = [];

  constructor(dataDir: string) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.filePath = path.join(dataDir, 'library.json');
    this.entries = this.load();
  }

  private load(): LibraryEntry[] {
    try {
      if (!fs.existsSync(this.filePath)) return [];
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(
        (item): item is LibraryEntry =>
          item &&
          typeof item.infoHash === 'string' &&
          typeof item.fileName === 'string' &&
          typeof item.fileIndex === 'number'
      );
    } catch {
      return [];
    }
  }

  private persist(): void {
    const tmpPath = `${this.filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(this.entries, null, 2), 'utf8');
    fs.renameSync(tmpPath, this.filePath);
  }

  getAll(): LibraryEntry[] {
    return [...this.entries].sort(
      (a, b) => (b.lastPlayedAt ?? b.addedAt) - (a.lastPlayedAt ?? a.addedAt)
    );
  }

  upsertTorrentEntry(input: {
    infoHash: string;
    name: string;
    fileName: string;
    fileIndex: number;
    fileSize: number;
    magnetURI: string;
    isTemporaryCache: boolean;
  }): LibraryEntry {
    const normalizedHash = input.infoHash.toLowerCase();
    const existingIdx = this.entries.findIndex(
      (e) => e.infoHash.toLowerCase() === normalizedHash && e.fileIndex === input.fileIndex
    );

    if (existingIdx !== -1) {
      const existing = this.entries[existingIdx]!;
      const updated: LibraryEntry = {
        ...existing,
        name: sanitizeDisplayName(input.name),
        fileName: sanitizeDisplayName(input.fileName),
        fileSize: input.fileSize > 0 ? input.fileSize : existing.fileSize,
        magnetURI: input.magnetURI || existing.magnetURI,
        isTemporaryCache: input.isTemporaryCache,
      };
      this.entries[existingIdx] = updated;
      this.persist();
      return { ...updated };
    }

    const created: LibraryEntry = {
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
      isTemporaryCache: input.isTemporaryCache,
    };

    this.entries.unshift(created);
    if (this.entries.length > 200) {
      this.entries = this.entries.slice(0, 200);
    }
    this.persist();
    return { ...created };
  }

  updateProgress(req: UpdateProgressRequest): LibraryEntry {
    const normalizedHash = req.infoHash.toLowerCase();
    const existingIdx = this.entries.findIndex(
      (e) => e.infoHash.toLowerCase() === normalizedHash && e.fileIndex === req.fileIndex
    );

    const safePos = Number.isFinite(req.playbackPosition) ? Math.max(0, req.playbackPosition) : 0;
    const safeDur = Number.isFinite(req.duration) ? Math.max(0, req.duration) : 0;

    if (existingIdx !== -1) {
      const existing = this.entries[existingIdx]!;
      const updated: LibraryEntry = {
        ...existing,
        playbackPosition: safePos,
        duration: safeDur > 0 ? safeDur : existing.duration,
        lastPlayedAt: Date.now(),
      };
      this.entries[existingIdx] = updated;
      this.persist();
      return { ...updated };
    }

    const created: LibraryEntry = {
      infoHash: normalizedHash,
      name: sanitizeDisplayName(req.fileName),
      fileName: sanitizeDisplayName(req.fileName),
      fileIndex: req.fileIndex,
      fileSize: 0,
      magnetURI: '',
      addedAt: Date.now(),
      lastPlayedAt: Date.now(),
      playbackPosition: safePos,
      duration: safeDur,
      extension: getFileExtension(req.fileName),
      isTemporaryCache: true,
    };

    this.entries.unshift(created);
    this.persist();
    return { ...created };
  }

  remove(infoHash: string, fileIndex?: number): boolean {
    const normalizedHash = infoHash.toLowerCase();
    const prevLength = this.entries.length;
    this.entries = this.entries.filter((e) => {
      if (e.infoHash.toLowerCase() !== normalizedHash) return true;
      if (fileIndex === undefined) return false;
      return e.fileIndex !== fileIndex;
    });
    if (this.entries.length !== prevLength) {
      this.persist();
      return true;
    }
    return false;
  }

  findEntry(infoHash: string, fileIndex: number): LibraryEntry | null {
    const normalizedHash = infoHash.toLowerCase();
    const found = this.entries.find(
      (e) => e.infoHash.toLowerCase() === normalizedHash && e.fileIndex === fileIndex
    );
    return found ? { ...found } : null;
  }
}
