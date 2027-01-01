import React, { useState } from 'react';
import { Play, Pause, Trash2, Users, ArrowDown, ArrowUp, Download } from 'lucide-react';
import type { TorrentSummary } from '../../shared/types.js';
import {
  cleanMediaTitle,
  formatBytes,
  formatETA,
  formatPercent,
  formatSpeed,
} from '../../shared/format.js';

interface DownloadsViewProps {
  torrents: TorrentSummary[];
  onOpenStream: (infoHash: string) => void;
  onPauseToggle: (torrent: TorrentSummary) => void;
  onRemoveTorrent: (infoHash: string, deleteData: boolean) => Promise<void>;
}

export const DownloadsView: React.FC<DownloadsViewProps> = ({
  torrents,
  onOpenStream,
  onPauseToggle,
  onRemoveTorrent,
}) => {
  const [confirmHash, setConfirmHash] = useState<string | null>(null);
  const [removingHash, setRemovingHash] = useState<string | null>(null);

  return (
    <div className="space-y-6 pb-12">
      <div>
        <h1 className="text-2xl font-semibold text-zinc-900 dark:text-zinc-100">
          Active Downloads
        </h1>
        <p className="text-sm text-zinc-500 dark:text-zinc-400 mt-1">
          Real-time BitTorrent transfers, connected peers, and upload/download speeds.
        </p>
      </div>

      {torrents.length === 0 ? (
        <div className="rounded-xl border border-zinc-200 dark:border-zinc-800/80 bg-white dark:bg-[#12141A] p-12 text-center">
          <div className="w-12 h-12 mx-auto rounded-xl bg-zinc-100 dark:bg-zinc-800/80 flex items-center justify-center mb-4">
            <Download className="w-5 h-5 text-zinc-400" />
          </div>
          <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
            No active torrents
          </p>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1 max-w-sm mx-auto">
            Start a torrent from the Home screen to monitor peer transfers, pause/resume downloads, or clean up cached data here.
          </p>
        </div>
      ) : (
        <div className="rounded-xl border border-zinc-200 dark:border-zinc-800/80 bg-white dark:bg-[#12141A] divide-y divide-zinc-200 dark:divide-zinc-800/70 overflow-hidden">
          {torrents.map((t) => {
            const isConfirming = confirmHash === t.infoHash;
            return (
              <div key={t.infoHash} className="p-5 hover:bg-zinc-50/70 dark:hover:bg-zinc-800/25 transition-colors">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-3">
                      <button
                        onClick={() => onOpenStream(t.infoHash)}
                        className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 hover:text-amber-600 dark:hover:text-amber-400 transition-colors truncate text-left cursor-pointer"
                      >
                        {cleanMediaTitle(t.name)}
                      </button>
                    </div>
                    <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                      {t.statusMessage} · {t.isTemporaryCache ? 'Temporary cache' : 'Saved download'}
                    </p>

                    <div className="mt-3 h-1.5 w-full rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                      <div
                        className={`h-full transition-all duration-300 ${
                          t.paused ? 'bg-zinc-500' : 'bg-amber-500'
                        }`}
                        style={{ width: `${Math.max(t.progress > 0 ? 2 : 0, t.progress * 100)}%` }}
                      />
                    </div>

                    <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                      <span>
                        {formatPercent(t.progress)}
                        {t.totalSize > 0 ? ` (${formatBytes(t.downloaded)} / ${formatBytes(t.totalSize)})` : ''}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <ArrowDown className="w-3 h-3" />
                        {formatSpeed(t.downloadSpeed)}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <ArrowUp className="w-3 h-3" />
                        {formatSpeed(t.uploadSpeed)}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Users className="w-3 h-3" />
                        {t.numPeers} peers ({t.numSeeders} seed)
                      </span>
                      <span>ETA {formatETA(t.timeRemaining)}</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {!isConfirming ? (
                      <>
                        <button
                          onClick={() => onOpenStream(t.infoHash)}
                          className="px-3 py-1.5 rounded-lg text-xs font-medium bg-amber-500 hover:bg-amber-400 text-zinc-950 transition-colors cursor-pointer whitespace-nowrap"
                        >
                          Open
                        </button>
                        <button
                          onClick={() => onPauseToggle(t)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium text-zinc-700 dark:text-zinc-200 bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 transition-colors cursor-pointer whitespace-nowrap"
                        >
                          {t.paused ? (
                            <>
                              <Play className="w-3.5 h-3.5 fill-current" />
                              Resume
                            </>
                          ) : (
                            <>
                              <Pause className="w-3.5 h-3.5" />
                              Pause
                            </>
                          )}
                        </button>
                        <button
                          onClick={() => setConfirmHash(t.infoHash)}
                          className="p-2 rounded-lg text-zinc-400 hover:text-red-500 hover:bg-red-500/10 transition-colors cursor-pointer"
                          aria-label={`Remove ${t.name}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </>
                    ) : (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          disabled={removingHash === t.infoHash}
                          onClick={async () => {
                            setRemovingHash(t.infoHash);
                            try {
                              await onRemoveTorrent(t.infoHash, false);
                            } finally {
                              setRemovingHash(null);
                              setConfirmHash(null);
                            }
                          }}
                          className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-zinc-200 dark:bg-zinc-800 text-zinc-800 dark:text-zinc-200 hover:bg-zinc-300 dark:hover:bg-zinc-700 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                        >
                          {removingHash === t.infoHash ? 'Removing…' : 'Keep Files'}
                        </button>
                        <button
                          disabled={removingHash === t.infoHash}
                          onClick={async () => {
                            setRemovingHash(t.infoHash);
                            try {
                              await onRemoveTorrent(t.infoHash, true);
                            } finally {
                              setRemovingHash(null);
                              setConfirmHash(null);
                            }
                          }}
                          className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white transition-colors cursor-pointer whitespace-nowrap"
                        >
                          {removingHash === t.infoHash ? 'Deleting…' : 'Delete Data'}
                        </button>
                        <button
                          disabled={removingHash === t.infoHash}
                          onClick={() => setConfirmHash(null)}
                          className="px-2 py-1.5 text-xs text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 disabled:opacity-50 cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    )}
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
