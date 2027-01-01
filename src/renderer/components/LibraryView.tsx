import React, { useMemo, useState } from 'react';
import { Play, Trash2, Search, Clock } from 'lucide-react';
import type { LibraryEntry } from '../../shared/types.js';
import {
  cleanMediaTitle,
  formatBytes,
  formatDuration,
  formatRelativeDate,
} from '../../shared/format.js';

import POSTER_IMAGE from '../../assets/images/streamio_poster_artwork_1798628406479.jpg';
import LIBRARY_ART from '../../assets/images/streamio_library_art_1798628407085.jpg';

interface LibraryViewProps {
  library: LibraryEntry[];
  onResumeEntry: (entry: LibraryEntry) => Promise<void>;
  onRemoveEntry: (infoHash: string, fileIndex: number) => Promise<void>;
}

export const LibraryView: React.FC<LibraryViewProps> = ({
  library,
  onResumeEntry,
  onRemoveEntry,
}) => {
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return library;
    return library.filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        item.fileName.toLowerCase().includes(q) ||
        item.extension.toLowerCase().includes(q)
    );
  }, [library, query]);

  return (
    <div className="space-y-6 pb-12">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-zinc-900 dark:text-zinc-100">Library</h1>
          <p className="text-sm text-zinc-500 dark:text-zinc-400 mt-1">
            Previously added torrents and playback progress. Temporary stream caches are cleared automatically based on your settings.
          </p>
        </div>

        {library.length > 0 && (
          <div className="relative w-full sm:w-64">
            <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter library..."
              className="w-full pl-9 pr-3 py-2 rounded-lg text-sm bg-white dark:bg-[#14171D] border border-zinc-200 dark:border-zinc-800 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 outline-none focus:border-amber-500/70 transition-colors"
            />
          </div>
        )}
      </div>

      {library.length === 0 ? (
        <div className="rounded-xl border border-zinc-200 dark:border-zinc-800/80 bg-white dark:bg-[#12141A] overflow-hidden grid grid-cols-1 md:grid-cols-[280px_1fr] items-stretch">
          <div className="relative aspect-[4/3] md:aspect-auto bg-zinc-900">
            <img
              src={LIBRARY_ART}
              alt="JustStreamIt media library"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
          </div>
          <div className="p-8 flex flex-col justify-center">
            <h2 className="text-lg font-semibold text-zinc-900 dark:text-zinc-100">
              No saved media yet
            </h2>
            <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400 max-w-md leading-relaxed">
              Every video you open in JustStreamIt is logged here with its magnet link and playback position so you can pick up right where you left off without keeping full video files on disk.
            </p>
          </div>
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-xl border border-zinc-200 dark:border-zinc-800/80 bg-white dark:bg-[#12141A] p-10 text-center">
          <p className="text-sm text-zinc-500 dark:text-zinc-400">
            No library entries match &ldquo;{query}&rdquo;.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {filtered.map((entry) => {
            const watchedPercent =
              entry.duration > 0 ? Math.min(100, (entry.playbackPosition / entry.duration) * 100) : 0;

            return (
              <div
                key={`${entry.infoHash}-${entry.fileIndex}`}
                className="group rounded-xl border border-zinc-200 dark:border-zinc-800/80 bg-white dark:bg-[#12141A] overflow-hidden flex flex-col"
              >
                <button
                  onClick={() => onResumeEntry(entry)}
                  className="relative aspect-video bg-zinc-900 overflow-hidden cursor-pointer text-left"
                >
                  <img
                    src={POSTER_IMAGE}
                    alt={entry.fileName}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover opacity-80 group-hover:scale-105 transition-transform duration-300"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent" />
                  <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                    <div className="w-11 h-11 rounded-full bg-amber-500 text-zinc-950 flex items-center justify-center shadow-lg">
                      <Play className="w-4 h-4 fill-current ml-0.5" />
                    </div>
                  </div>
                  {watchedPercent > 0 && (
                    <div className="absolute bottom-0 inset-x-0 h-1 bg-zinc-800">
                      <div
                        className="h-full bg-amber-500"
                        style={{ width: `${Math.max(4, watchedPercent)}%` }}
                      />
                    </div>
                  )}
                </button>

                <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                      {cleanMediaTitle(entry.fileName)}
                    </h3>
                    <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono tabular-nums">
                      <span>{formatBytes(entry.fileSize)}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-sans">{formatRelativeDate(entry.addedAt)}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-sans">
                        {entry.isTemporaryCache ? 'Stream cache' : 'Saved'}
                      </span>
                    </p>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-3 border-t border-zinc-200 dark:border-zinc-800/70">
                    <button
                      onClick={() => onResumeEntry(entry)}
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-600 dark:text-amber-400 hover:underline cursor-pointer"
                    >
                      {entry.playbackPosition > 10 ? (
                        <>
                          <Clock className="w-3.5 h-3.5" />
                          Resume at {formatDuration(entry.playbackPosition)}
                        </>
                      ) : (
                        <>
                          <Play className="w-3.5 h-3.5 fill-current" />
                          Stream
                        </>
                      )}
                    </button>

                    <button
                      onClick={() => onRemoveEntry(entry.infoHash, entry.fileIndex)}
                      className="p-1.5 rounded-lg text-zinc-400 hover:text-red-500 hover:bg-red-500/10 transition-colors cursor-pointer"
                      aria-label={`Remove ${entry.fileName} from library`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
