import React from 'react';
import { Play, Clock, Users, HardDrive, Film } from 'lucide-react';
import type { LibraryEntry, TorrentSummary } from '../../shared/types.js';
import {
  cleanMediaTitle,
  formatBytes,
  formatDuration,
  formatPercent,
  formatRelativeDate,
  formatSpeed,
} from '../../shared/format.js';
import { TorrentInputBar } from './TorrentInputBar.js';

import HERO_IMAGE from '../../assets/images/streamio_hero_backdrop_1798628406573.jpg';
import POSTER_IMAGE from '../../assets/images/streamio_poster_artwork_1798628406479.jpg';

interface HomeViewProps {
  torrents: TorrentSummary[];
  library: LibraryEntry[];
  onStreamMagnet: (magnetURI: string) => Promise<void>;
  onImportTorrentFile: (file?: File) => Promise<void>;
  onOpenStream: (infoHash: string) => void;
  onResumeLibraryEntry: (entry: LibraryEntry) => Promise<void>;
  onNavigateLibrary: () => void;
  onNavigateDownloads: () => void;
}

export const HomeView: React.FC<HomeViewProps> = ({
  torrents,
  library,
  onStreamMagnet,
  onImportTorrentFile,
  onOpenStream,
  onResumeLibraryEntry,
  onNavigateLibrary,
  onNavigateDownloads,
}) => {
  const activeStreams = torrents.filter((t) => !t.paused && t.status !== 'error');
  const recentlyPlayed = library.filter((e) => e.lastPlayedAt !== null).slice(0, 4);
  const recentlyAdded = library.slice(0, 6);

  return (
    <div className="space-y-10 pb-12">
      {/* Hero streaming deck */}
      <section className="relative rounded-2xl overflow-hidden border border-zinc-200 dark:border-zinc-800/80 bg-[#0D0F14]">
        <div className="absolute inset-0">
          <img
            src={HERO_IMAGE}
            alt="JustStreamIt screening theater"
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover opacity-35 dark:opacity-45"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#0B0C0F] via-[#0B0C0F]/80 to-[#0B0C0F]/45" />
        </div>

        <div className="relative z-10 px-6 sm:px-10 py-10 sm:py-12 max-w-4xl">
          <h1
            className="text-3xl sm:text-4xl font-semibold tracking-tight text-white"
            style={{ textWrap: 'balance' }}
          >
            Stream any torrent instantly
          </h1>
          <p className="mt-3 text-sm sm:text-base text-zinc-300 max-w-2xl leading-relaxed">
            Paste a magnet link or import a .torrent file. JustStreamIt prioritizes the opening segments sequentially so playback starts while the remaining pieces transfer in the background.
          </p>

          <div className="mt-7">
            <TorrentInputBar
              onStreamMagnet={onStreamMagnet}
              onImportTorrentFile={onImportTorrentFile}
            />
          </div>

          <p className="mt-3 text-xs text-zinc-400">
            Supports MP4, WebM, MKV, MOV, and AVI streams. Only stream content you are authorized to access.
          </p>
        </div>
      </section>

      {/* Active streams */}
      <section>
        <div className="flex items-baseline justify-between mb-4">
          <h2 className="text-lg font-semibold text-zinc-900 dark:text-zinc-100">
            Active Streams
          </h2>
          {torrents.length > 0 && (
            <button
              onClick={onNavigateDownloads}
              className="text-xs font-medium text-zinc-500 hover:text-amber-600 dark:hover:text-amber-400 transition-colors cursor-pointer"
            >
              Manage all downloads
            </button>
          )}
        </div>

        {activeStreams.length === 0 ? (
          <div className="rounded-xl border border-zinc-200 dark:border-zinc-800/80 bg-white dark:bg-[#12141A] px-6 py-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <div className="w-11 h-11 rounded-lg bg-zinc-100 dark:bg-zinc-800/80 flex items-center justify-center shrink-0">
                <Film className="w-5 h-5 text-zinc-400" />
              </div>
              <div>
                <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
                  No active streams right now
                </p>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                  Paste a magnet link or import a .torrent file above to connect to peers and begin buffering.
                </p>
              </div>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {activeStreams.map((t) => (
              <button
                key={t.infoHash}
                onClick={() => onOpenStream(t.infoHash)}
                className="group text-left rounded-xl border border-zinc-200 dark:border-zinc-800/80 bg-white dark:bg-[#12141A] hover:border-amber-500/50 transition-colors overflow-hidden flex flex-col cursor-pointer"
              >
                <div className="p-5 flex-1">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                        {cleanMediaTitle(t.name)}
                      </p>
                      <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400 truncate">
                        {t.statusMessage}
                      </p>
                    </div>
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-600 dark:text-amber-400 shrink-0">
                      <Play className="w-3.5 h-3.5 fill-current" />
                      Open
                    </span>
                  </div>

                  <div className="mt-4 h-1.5 w-full rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                    <div
                      className="h-full bg-amber-500 transition-all duration-300"
                      style={{ width: `${Math.max(2, t.progress * 100)}%` }}
                    />
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                    <span>{formatPercent(t.progress)}</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatSpeed(t.downloadSpeed)}</span>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1">
                      <Users className="w-3 h-3" />
                      {t.numPeers} peers
                    </span>
                    {t.totalSize > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{formatBytes(t.totalSize)}</span>
                      </>
                    )}
                  </div>
                </div>
              </button>
            ))}
          </div>
        )}
      </section>

      {/* Recently played */}
      {recentlyPlayed.length > 0 && (
        <section>
          <div className="flex items-baseline justify-between mb-4">
            <h2 className="text-lg font-semibold text-zinc-900 dark:text-zinc-100">
              Recently Played
            </h2>
            <button
              onClick={onNavigateLibrary}
              className="text-xs font-medium text-zinc-500 hover:text-amber-600 dark:hover:text-amber-400 transition-colors cursor-pointer"
            >
              View library
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {recentlyPlayed.map((entry) => {
              const watchedRatio =
                entry.duration > 0 ? Math.min(1, entry.playbackPosition / entry.duration) : 0;
              return (
                <button
                  key={`${entry.infoHash}-${entry.fileIndex}`}
                  onClick={() => onResumeLibraryEntry(entry)}
                  className="group text-left rounded-xl border border-zinc-200 dark:border-zinc-800/80 bg-white dark:bg-[#12141A] hover:border-amber-500/50 transition-colors overflow-hidden cursor-pointer"
                >
                  <div className="relative aspect-video bg-zinc-900 overflow-hidden">
                    <img
                      src={POSTER_IMAGE}
                      alt={entry.fileName}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover opacity-75 group-hover:scale-105 transition-transform duration-300"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent" />
                    <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                      <div className="w-10 h-10 rounded-full bg-amber-500 text-zinc-950 flex items-center justify-center">
                        <Play className="w-4 h-4 fill-current ml-0.5" />
                      </div>
                    </div>
                    {watchedRatio > 0 && (
                      <div className="absolute bottom-0 inset-x-0 h-1 bg-zinc-800">
                        <div
                          className="h-full bg-amber-500"
                          style={{ width: `${Math.max(4, watchedRatio * 100)}%` }}
                        />
                      </div>
                    )}
                  </div>
                  <div className="p-3.5">
                    <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100 truncate">
                      {cleanMediaTitle(entry.fileName)}
                    </p>
                    <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5 font-mono tabular-nums">
                      <Clock className="w-3 h-3 shrink-0" />
                      <span>
                        {entry.playbackPosition > 5
                          ? `${formatDuration(entry.playbackPosition)}`
                          : formatRelativeDate(entry.lastPlayedAt ?? entry.addedAt)}
                      </span>
                      {entry.fileSize > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{formatBytes(entry.fileSize)}</span>
                        </>
                      )}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Recently added table */}
      <section>
        <div className="flex items-baseline justify-between mb-4">
          <h2 className="text-lg font-semibold text-zinc-900 dark:text-zinc-100">
            Recently Added
          </h2>
          {library.length > 0 && (
            <button
              onClick={onNavigateLibrary}
              className="text-xs font-medium text-zinc-500 hover:text-amber-600 dark:hover:text-amber-400 transition-colors cursor-pointer"
            >
              Open library
            </button>
          )}
        </div>

        {recentlyAdded.length === 0 ? (
          <div className="rounded-xl border border-zinc-200 dark:border-zinc-800/80 bg-white dark:bg-[#12141A] px-6 py-8 flex items-center gap-4">
            <div className="w-11 h-11 rounded-lg bg-zinc-100 dark:bg-zinc-800/80 flex items-center justify-center shrink-0">
              <HardDrive className="w-5 h-5 text-zinc-400" />
            </div>
            <div>
              <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
                Your library is empty
              </p>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                Torrents you add appear here automatically so you can resume watching later without hunting for links.
              </p>
            </div>
          </div>
        ) : (
          <div className="rounded-xl border border-zinc-200 dark:border-zinc-800/80 bg-white dark:bg-[#12141A] divide-y divide-zinc-200 dark:divide-zinc-800/70 overflow-hidden">
            {recentlyAdded.map((entry) => (
              <div
                key={`${entry.infoHash}-${entry.fileIndex}`}
                className="px-5 py-3.5 flex items-center justify-between gap-4 hover:bg-zinc-50 dark:hover:bg-zinc-800/40 transition-colors"
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100 truncate">
                    {cleanMediaTitle(entry.fileName)}
                  </p>
                  <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400 flex items-center gap-2 font-mono tabular-nums">
                    <span>{formatBytes(entry.fileSize)}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-sans">{formatRelativeDate(entry.addedAt)}</span>
                    <span aria-hidden="true">·</span>
                    <span>{entry.extension.replace('.', '').toUpperCase() || 'VIDEO'}</span>
                  </p>
                </div>
                <button
                  onClick={() => onResumeLibraryEntry(entry)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:text-zinc-950 bg-zinc-100 dark:bg-zinc-800 hover:bg-amber-500 dark:hover:bg-amber-500 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  {entry.playbackPosition > 10 ? 'Resume' : 'Stream'}
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
