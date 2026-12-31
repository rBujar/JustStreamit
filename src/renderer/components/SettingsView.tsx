import React, { useEffect, useState } from 'react';
import { Folder, Trash2, Check, Sun, Moon } from 'lucide-react';
import type { AppSettings, StorageStats } from '../../shared/types.js';
import { formatBytes } from '../../shared/format.js';

interface SettingsViewProps {
  settings: AppSettings;
  storage: StorageStats | null;
  onUpdateSettings: (partial: Partial<AppSettings>) => Promise<void>;
  onClearCache: () => Promise<{ clearedBytes: number }>;
  onPickFolder?: () => Promise<string | null>;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  storage,
  onUpdateSettings,
  onClearCache,
  onPickFolder,
}) => {
  const [downloadPathDraft, setDownloadPathDraft] = useState(settings.downloadPath);
  const [cacheLimitDraft, setCacheLimitDraft] = useState(String(settings.cacheLimitMB));
  const [maxDownDraft, setMaxDownDraft] = useState(String(settings.maxDownloadSpeedKBps));
  const [maxUpDraft, setMaxUpDraft] = useState(String(settings.maxUploadSpeedKBps));
  const [maxConnsDraft, setMaxConnsDraft] = useState(String(settings.maxConnections));
  const [bufferDraft, setBufferDraft] = useState(String(settings.bufferThresholdMB));
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [clearing, setClearing] = useState(false);

  // Keep local drafts synchronized whenever server snapshot updates settings
  useEffect(() => {
    setDownloadPathDraft(settings.downloadPath);
    setCacheLimitDraft(String(settings.cacheLimitMB));
    setMaxDownDraft(String(settings.maxDownloadSpeedKBps));
    setMaxUpDraft(String(settings.maxUploadSpeedKBps));
    setMaxConnsDraft(String(settings.maxConnections));
    setBufferDraft(String(settings.bufferThresholdMB));
  }, [
    settings.downloadPath,
    settings.cacheLimitMB,
    settings.maxDownloadSpeedKBps,
    settings.maxUploadSpeedKBps,
    settings.maxConnections,
    settings.bufferThresholdMB,
  ]);

  const notify = (message: string) => {
    setSavedNotice(message);
    window.setTimeout(() => setSavedNotice(null), 2600);
  };

  const handleSave = async (partial: Partial<AppSettings>, message = 'Settings saved') => {
    await onUpdateSettings(partial);
    notify(message);
  };

  const handleBrowseFolder = async () => {
    if (!onPickFolder) return;
    const chosen = await onPickFolder();
    if (chosen) {
      setDownloadPathDraft(chosen);
      await handleSave({ downloadPath: chosen }, 'Cache directory updated');
    }
  };

  const handleClearCache = async () => {
    setClearing(true);
    try {
      const result = await onClearCache();
      notify(`Cleared ${formatBytes(result.clearedBytes)} from temporary cache`);
    } finally {
      setClearing(false);
    }
  };

  return (
    <div className="space-y-8 pb-12 max-w-3xl">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-zinc-900 dark:text-zinc-100">Settings</h1>
          <p className="text-sm text-zinc-500 dark:text-zinc-400 mt-1">
            Configure storage, bandwidth limits, buffering behavior, and appearance.
          </p>
        </div>
        {savedNotice && (
          <div className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-600 dark:text-amber-400 shrink-0 pt-1">
            <Check className="w-3.5 h-3.5" />
            {savedNotice}
          </div>
        )}
      </div>

      {/* Appearance */}
      <section className="rounded-xl border border-zinc-200 dark:border-zinc-800/80 bg-white dark:bg-[#12141A] p-6 space-y-4">
        <div>
          <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">Appearance</h2>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
            Choose between the cinema dark interface or light mode.
          </p>
        </div>
        <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800">
          <button
            onClick={() => handleSave({ theme: 'dark' }, 'Dark theme active')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
              settings.theme === 'dark'
                ? 'bg-zinc-800 text-white shadow-sm'
                : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
            }`}
          >
            <Moon className="w-3.5 h-3.5" />
            Dark
          </button>
          <button
            onClick={() => handleSave({ theme: 'light' }, 'Light theme active')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
              settings.theme === 'light'
                ? 'bg-white text-zinc-900 shadow-sm'
                : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
            }`}
          >
            <Sun className="w-3.5 h-3.5" />
            Light
          </button>
        </div>
      </section>

      {/* Storage & Cache */}
      <section className="rounded-xl border border-zinc-200 dark:border-zinc-800/80 bg-white dark:bg-[#12141A] p-6 space-y-5">
        <div>
          <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            Storage & Streaming Cache
          </h2>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
            JustStreamIt keeps temporary video pieces separate from permanent downloads.
          </p>
        </div>

        <div className="space-y-2">
          <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
            Default Cache & Download Location
          </label>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={downloadPathDraft}
              onChange={(e) => setDownloadPathDraft(e.target.value)}
              className="flex-1 px-3 py-2 rounded-lg text-sm font-mono bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-zinc-900 dark:text-zinc-100 outline-none focus:border-amber-500/70"
            />
            {onPickFolder ? (
              <button
                onClick={handleBrowseFolder}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 text-zinc-800 dark:text-zinc-200 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Folder className="w-3.5 h-3.5" />
                Browse
              </button>
            ) : (
              <button
                onClick={() => handleSave({ downloadPath: downloadPathDraft }, 'Cache path updated')}
                className="px-4 py-2 rounded-lg text-xs font-medium bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 text-zinc-800 dark:text-zinc-200 transition-colors cursor-pointer whitespace-nowrap"
              >
                Apply Path
              </button>
            )}
          </div>
          {storage?.diskFreeBytes !== null && storage?.diskFreeBytes !== undefined && (
            <p className="text-xs text-zinc-500 font-mono tabular-nums">
              {formatBytes(storage.diskFreeBytes)} free disk space · {formatBytes(storage.cacheUsedBytes)} currently in temporary cache
            </p>
          )}
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-4 border-t border-zinc-200 dark:border-zinc-800/70">
          <div>
            <p className="text-xs font-medium text-zinc-800 dark:text-zinc-200">
              Cache Size Limit (MB)
            </p>
            <p className="text-xs text-zinc-500 mt-0.5">
              Target maximum disk usage for temporary streaming segments.
            </p>
          </div>
          <input
            type="number"
            min={256}
            max={102400}
            step={256}
            value={cacheLimitDraft}
            onChange={(e) => setCacheLimitDraft(e.target.value)}
            onBlur={() => {
              const val = Math.max(256, Math.min(102400, Number.parseInt(cacheLimitDraft, 10) || 2048));
              setCacheLimitDraft(String(val));
              if (val !== settings.cacheLimitMB) handleSave({ cacheLimitMB: val });
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur();
            }}
            className="w-28 px-3 py-1.5 rounded-lg text-sm font-mono tabular-nums bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-zinc-900 dark:text-zinc-100 outline-none focus:border-amber-500/70"
          />
        </div>

        <div className="flex items-center justify-between gap-4 pt-4 border-t border-zinc-200 dark:border-zinc-800/70">
          <div>
            <p className="text-xs font-medium text-zinc-800 dark:text-zinc-200">
              Keep downloaded files after streaming
            </p>
            <p className="text-xs text-zinc-500 mt-0.5">
              When disabled, streamed torrents are stored in temporary cache and cleaned up when removed.
            </p>
          </div>
          <button
            role="switch"
            aria-checked={settings.keepFilesAfterStream}
            onClick={() => handleSave({ keepFilesAfterStream: !settings.keepFilesAfterStream })}
            className={`w-10 h-6 rounded-full transition-colors p-0.5 cursor-pointer shrink-0 ${
              settings.keepFilesAfterStream ? 'bg-amber-500' : 'bg-zinc-300 dark:bg-zinc-700'
            }`}
          >
            <div
              className={`w-5 h-5 rounded-full bg-white transition-transform ${
                settings.keepFilesAfterStream ? 'translate-x-4' : 'translate-x-0'
              }`}
            />
          </button>
        </div>

        <div className="flex items-center justify-between gap-4 pt-4 border-t border-zinc-200 dark:border-zinc-800/70">
          <div>
            <p className="text-xs font-medium text-zinc-800 dark:text-zinc-200">
              Clear Temporary Torrent Data
            </p>
            <p className="text-xs text-zinc-500 mt-0.5">
              Removes cached segments from inactive streams without affecting your library history.
            </p>
          </div>
          <button
            onClick={handleClearCache}
            disabled={clearing}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-zinc-100 dark:bg-zinc-800 hover:bg-red-500/15 hover:text-red-500 text-zinc-700 dark:text-zinc-200 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60"
          >
            <Trash2 className="w-3.5 h-3.5" />
            {clearing ? 'Clearing...' : 'Clear Cache'}
          </button>
        </div>
      </section>

      {/* Network & Connections */}
      <section className="rounded-xl border border-zinc-200 dark:border-zinc-800/80 bg-white dark:bg-[#12141A] p-6 space-y-5">
        <div>
          <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            Network & Bandwidth
          </h2>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
            Set speed limits in KB/s. Enter 0 for unlimited throughput.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
              Max Download (KB/s)
            </label>
            <input
              type="number"
              min={0}
              max={500000}
              step={128}
              value={maxDownDraft}
              onChange={(e) => setMaxDownDraft(e.target.value)}
              onBlur={() => {
                const val = Math.max(0, Math.min(500000, Number.parseInt(maxDownDraft, 10) || 0));
                setMaxDownDraft(String(val));
                if (val !== settings.maxDownloadSpeedKBps) handleSave({ maxDownloadSpeedKBps: val });
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur();
              }}
              className="w-full px-3 py-2 rounded-lg text-sm font-mono tabular-nums bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-zinc-900 dark:text-zinc-100 outline-none focus:border-amber-500/70"
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
              Max Upload (KB/s)
            </label>
            <input
              type="number"
              min={0}
              max={500000}
              step={64}
              value={maxUpDraft}
              onChange={(e) => setMaxUpDraft(e.target.value)}
              onBlur={() => {
                const val = Math.max(0, Math.min(500000, Number.parseInt(maxUpDraft, 10) || 0));
                setMaxUpDraft(String(val));
                if (val !== settings.maxUploadSpeedKBps) handleSave({ maxUploadSpeedKBps: val });
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur();
              }}
              className="w-full px-3 py-2 rounded-lg text-sm font-mono tabular-nums bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-zinc-900 dark:text-zinc-100 outline-none focus:border-amber-500/70"
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
              Max Connections
            </label>
            <input
              type="number"
              min={10}
              max={300}
              step={5}
              value={maxConnsDraft}
              onChange={(e) => setMaxConnsDraft(e.target.value)}
              onBlur={() => {
                const val = Math.max(10, Math.min(300, Number.parseInt(maxConnsDraft, 10) || 55));
                setMaxConnsDraft(String(val));
                if (val !== settings.maxConnections) handleSave({ maxConnections: val });
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur();
              }}
              className="w-full px-3 py-2 rounded-lg text-sm font-mono tabular-nums bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-zinc-900 dark:text-zinc-100 outline-none focus:border-amber-500/70"
            />
          </div>
        </div>
      </section>

      {/* Playback & Buffering */}
      <section className="rounded-xl border border-zinc-200 dark:border-zinc-800/80 bg-white dark:bg-[#12141A] p-6 space-y-5">
        <div>
          <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            Streaming & Playback
          </h2>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
            Tune startup buffer size and compatibility playback options.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <p className="text-xs font-medium text-zinc-800 dark:text-zinc-200">
              Startup Buffer Threshold (MB)
            </p>
            <p className="text-xs text-zinc-500 mt-0.5">
              Amount of sequential video data buffered before playback begins.
            </p>
          </div>
          <input
            type="number"
            min={1}
            max={128}
            step={1}
            value={bufferDraft}
            onChange={(e) => setBufferDraft(e.target.value)}
            onBlur={() => {
              const val = Math.max(1, Math.min(128, Number.parseInt(bufferDraft, 10) || 6));
              setBufferDraft(String(val));
              if (val !== settings.bufferThresholdMB) handleSave({ bufferThresholdMB: val });
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur();
            }}
            className="w-24 px-3 py-1.5 rounded-lg text-sm font-mono tabular-nums bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-zinc-900 dark:text-zinc-100 outline-none focus:border-amber-500/70"
          />
        </div>

        <div className="flex items-center justify-between gap-4 pt-4 border-t border-zinc-200 dark:border-zinc-800/70">
          <div>
            <p className="text-xs font-medium text-zinc-800 dark:text-zinc-200">
              Automatically start playback when ready
            </p>
            <p className="text-xs text-zinc-500 mt-0.5">
              Launch the video player as soon as the startup buffer threshold is reached.
            </p>
          </div>
          <button
            role="switch"
            aria-checked={settings.autoPlayWhenReady}
            onClick={() => handleSave({ autoPlayWhenReady: !settings.autoPlayWhenReady })}
            className={`w-10 h-6 rounded-full transition-colors p-0.5 cursor-pointer shrink-0 ${
              settings.autoPlayWhenReady ? 'bg-amber-500' : 'bg-zinc-300 dark:bg-zinc-700'
            }`}
          >
            <div
              className={`w-5 h-5 rounded-full bg-white transition-transform ${
                settings.autoPlayWhenReady ? 'translate-x-4' : 'translate-x-0'
              }`}
            />
          </button>
        </div>

        <div className="flex items-center justify-between gap-4 pt-4 border-t border-zinc-200 dark:border-zinc-800/70">
          <div>
            <p className="text-xs font-medium text-zinc-800 dark:text-zinc-200">
              Automatically resume previous playback
            </p>
            <p className="text-xs text-zinc-500 mt-0.5">
              Jump straight to your saved timestamp when reopening a video from your library.
            </p>
          </div>
          <button
            role="switch"
            aria-checked={settings.autoResumePlayback}
            onClick={() => handleSave({ autoResumePlayback: !settings.autoResumePlayback })}
            className={`w-10 h-6 rounded-full transition-colors p-0.5 cursor-pointer shrink-0 ${
              settings.autoResumePlayback ? 'bg-amber-500' : 'bg-zinc-300 dark:bg-zinc-700'
            }`}
          >
            <div
              className={`w-5 h-5 rounded-full bg-white transition-transform ${
                settings.autoResumePlayback ? 'translate-x-4' : 'translate-x-0'
              }`}
            />
          </button>
        </div>

        <div className="flex items-center justify-between gap-4 pt-4 border-t border-zinc-200 dark:border-zinc-800/70">
          <div>
            <p className="text-xs font-medium text-zinc-800 dark:text-zinc-200">
              Enable FFmpeg compatibility streaming
            </p>
            <p className="text-xs text-zinc-500 mt-0.5">
              {storage?.ffmpegAvailable
                ? `FFmpeg detected (${storage.ffmpegVersion ?? 'available'}) — enables automatic H.264/AAC conversion for HEVC, 10-bit, MKV, MOV, and AVI playback.`
                : 'FFmpeg not detected on this system. Native MP4 and WebM streaming remain available.'}
            </p>
          </div>
          <button
            role="switch"
            aria-checked={settings.enableTranscoding}
            onClick={() => handleSave({ enableTranscoding: !settings.enableTranscoding })}
            className={`w-10 h-6 rounded-full transition-colors p-0.5 cursor-pointer shrink-0 ${
              settings.enableTranscoding ? 'bg-amber-500' : 'bg-zinc-300 dark:bg-zinc-700'
            }`}
          >
            <div
              className={`w-5 h-5 rounded-full bg-white transition-transform ${
                settings.enableTranscoding ? 'translate-x-4' : 'translate-x-0'
              }`}
            />
          </button>
        </div>
      </section>
    </div>
  );
};
