import React, { useRef, useState } from 'react';
import { Clipboard, Upload, Play, AlertCircle, Loader2, X } from 'lucide-react';
import { validateMagnetURI } from '../../shared/validators.js';

interface TorrentInputBarProps {
  onStreamMagnet: (magnetURI: string) => Promise<void>;
  onImportTorrentFile: (file?: File) => Promise<void>;
  compact?: boolean;
}

export const TorrentInputBar: React.FC<TorrentInputBarProps> = ({
  onStreamMagnet,
  onImportTorrentFile,
  compact = false,
}) => {
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setError(null);
    const check = validateMagnetURI(value);
    if (!check.valid || !check.normalizedMagnet) {
      setError(check.error ?? 'Invalid magnet link.');
      return;
    }

    setSubmitting(true);
    try {
      await onStreamMagnet(check.normalizedMagnet);
      setValue('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start torrent stream.');
    } finally {
      setSubmitting(false);
    }
  };

  const handlePaste = async () => {
    setError(null);
    try {
      const text = await navigator.clipboard.readText();
      if (!text?.trim()) {
        setError('Clipboard is empty. Copy a magnet link first.');
        return;
      }
      setValue(text.trim());
    } catch {
      setError('Clipboard access was denied. Press Ctrl+V inside the field to paste.');
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    setSubmitting(true);
    try {
      await onImportTorrentFile(file);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to import .torrent file.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleImportClick = async () => {
    setError(null);
    // In Electron desktop mode, trigger native file dialog directly via IPC
    if (window.streamio?.pickTorrentFileDialog) {
      setSubmitting(true);
      try {
        await onImportTorrentFile(undefined);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to import .torrent file.');
      } finally {
        setSubmitting(false);
      }
      return;
    }
    fileInputRef.current?.click();
  };

  return (
    <div className="w-full">
      <form
        onSubmit={handleSubmit}
        className={`flex flex-col sm:flex-row items-stretch sm:items-center gap-2 ${
          compact ? 'p-1.5' : 'p-2'
        } rounded-xl bg-white dark:bg-[#14171D] border border-zinc-200 dark:border-zinc-800 focus-within:border-amber-500/70 transition-colors`}
      >
        <div className="flex-1 flex items-center gap-2 min-w-0 px-2">
          <input
            type="text"
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              if (error) setError(null);
            }}
            placeholder="Paste a magnet link (magnet:?xt=urn:btih:...)"
            className="w-full bg-transparent text-sm text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 outline-none py-2 font-sans"
            aria-label="Magnet link"
            spellCheck={false}
          />
          {value && (
            <button
              type="button"
              onClick={() => setValue('')}
              className="p-1 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 transition-colors cursor-pointer"
              aria-label="Clear input"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={handlePaste}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white bg-zinc-100 dark:bg-zinc-800/80 hover:bg-zinc-200 dark:hover:bg-zinc-700 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Clipboard className="w-3.5 h-3.5" />
            Paste
          </button>

          <button
            type="button"
            onClick={handleImportClick}
            disabled={submitting}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white bg-zinc-100 dark:bg-zinc-800/80 hover:bg-zinc-200 dark:hover:bg-zinc-700 transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60"
          >
            <Upload className="w-3.5 h-3.5" />
            Import .torrent
          </button>

          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-zinc-950 transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60"
          >
            {submitting ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Play className="w-3.5 h-3.5 fill-current" />
            )}
            Stream
          </button>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept=".torrent,application/x-bittorrent"
          onChange={handleFileChange}
          className="hidden"
          aria-hidden="true"
        />
      </form>

      {error && (
        <div
          role="alert"
          className="mt-2.5 flex items-start gap-2 px-3 py-2 rounded-lg bg-red-500/10 border border-red-500/25 text-xs text-red-700 dark:text-red-300"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}
    </div>
  );
};
