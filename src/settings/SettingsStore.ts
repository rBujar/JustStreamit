import fs from 'node:fs';
import path from 'node:path';
import type { AppSettings } from '../shared/types.js';

export class SettingsStore {
  private readonly filePath: string;
  private readonly defaultDownloadPath: string;
  private settings: AppSettings;

  constructor(dataDir: string, defaultDownloadPath: string) {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.mkdirSync(defaultDownloadPath, { recursive: true });
    this.defaultDownloadPath = path.resolve(defaultDownloadPath);
    this.filePath = path.join(dataDir, 'settings.json');
    this.settings = this.load();
  }

  private getDefaults(): AppSettings {
    return {
      downloadPath: this.defaultDownloadPath,
      cacheLimitMB: 2048,
      maxDownloadSpeedKBps: 0, // 0 = unlimited
      maxUploadSpeedKBps: 512,
      maxConnections: 55,
      bufferThresholdMB: 6,
      autoPlayWhenReady: true,
      autoResumePlayback: true,
      keepFilesAfterStream: false,
      enableTranscoding: true,
      subtitleSize: 'medium',
      subtitleBackground: 'translucent',
      theme: 'dark',
    };
  }

  private load(): AppSettings {
    const defaults = this.getDefaults();
    try {
      if (!fs.existsSync(this.filePath)) {
        this.persist(defaults);
        return defaults;
      }
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as Partial<AppSettings>;
      return this.sanitize(raw, defaults);
    } catch {
      return defaults;
    }
  }

  private sanitize(partial: Partial<AppSettings>, base: AppSettings): AppSettings {
    const next: AppSettings = { ...base };

    if (typeof partial.downloadPath === 'string') {
      const cleaned = partial.downloadPath.replace(/\u0000/g, '').trim();
      if (cleaned.length > 0 && path.isAbsolute(cleaned)) {
        try {
          fs.mkdirSync(cleaned, { recursive: true });
          next.downloadPath = path.resolve(cleaned);
        } catch {
          // Keep previous valid path if the requested directory cannot be created
        }
      }
    }

    if (typeof partial.cacheLimitMB === 'number' && Number.isFinite(partial.cacheLimitMB)) {
      next.cacheLimitMB = Math.round(Math.max(256, Math.min(102400, partial.cacheLimitMB)));
    }

    if (typeof partial.maxDownloadSpeedKBps === 'number' && Number.isFinite(partial.maxDownloadSpeedKBps)) {
      next.maxDownloadSpeedKBps = Math.round(Math.max(0, Math.min(500000, partial.maxDownloadSpeedKBps)));
    }

    if (typeof partial.maxUploadSpeedKBps === 'number' && Number.isFinite(partial.maxUploadSpeedKBps)) {
      next.maxUploadSpeedKBps = Math.round(Math.max(0, Math.min(500000, partial.maxUploadSpeedKBps)));
    }

    if (typeof partial.maxConnections === 'number' && Number.isFinite(partial.maxConnections)) {
      next.maxConnections = Math.round(Math.max(10, Math.min(300, partial.maxConnections)));
    }

    if (typeof partial.bufferThresholdMB === 'number' && Number.isFinite(partial.bufferThresholdMB)) {
      next.bufferThresholdMB = Math.round(Math.max(1, Math.min(128, partial.bufferThresholdMB)));
    }

    if (typeof partial.autoPlayWhenReady === 'boolean') next.autoPlayWhenReady = partial.autoPlayWhenReady;
    if (typeof partial.autoResumePlayback === 'boolean') next.autoResumePlayback = partial.autoResumePlayback;
    if (typeof partial.keepFilesAfterStream === 'boolean') next.keepFilesAfterStream = partial.keepFilesAfterStream;
    if (typeof partial.enableTranscoding === 'boolean') next.enableTranscoding = partial.enableTranscoding;
    if (partial.subtitleSize === 'small' || partial.subtitleSize === 'medium' || partial.subtitleSize === 'large') {
      next.subtitleSize = partial.subtitleSize;
    }
    if (
      partial.subtitleBackground === 'translucent' ||
      partial.subtitleBackground === 'solid' ||
      partial.subtitleBackground === 'shadow'
    ) {
      next.subtitleBackground = partial.subtitleBackground;
    }
    if (partial.theme === 'dark' || partial.theme === 'light') next.theme = partial.theme;

    return next;
  }

  private persist(data: AppSettings): void {
    const tmpPath = `${this.filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmpPath, this.filePath);
  }

  getAll(): AppSettings {
    return { ...this.settings };
  }

  update(partial: Partial<AppSettings>): AppSettings {
    this.settings = this.sanitize(partial, this.settings);
    this.persist(this.settings);
    return this.getAll();
  }
}
