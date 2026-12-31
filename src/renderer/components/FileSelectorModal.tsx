import React from 'react';
import { Film, X, Play } from 'lucide-react';
import type { TorrentFileInfo, TorrentSummary } from '../../shared/types.js';
import { formatBytes } from '../../shared/format.js';

interface FileSelectorModalProps {
  torrent: TorrentSummary;
  onSelectFile: (infoHash: string, fileIndex: number) => void;
  onClose: () => void;
}

export const FileSelectorModal: React.FC<FileSelectorModalProps> = ({
  torrent,
  onSelectFile,
  onClose,
}) => {
  const candidates: TorrentFileInfo[] =
    torrent.videoFiles.length > 0 ? torrent.videoFiles : torrent.files;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Choose video file to stream"
        className="w-full max-w-xl rounded-xl bg-white dark:bg-[#12141A] border border-zinc-200 dark:border-zinc-800 shadow-2xl overflow-hidden"
      >
        <div className="px-6 py-4 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100 truncate">
              Select a video to stream
            </h3>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate mt-0.5">
              {torrent.name}
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-[380px] overflow-y-auto divide-y divide-zinc-200 dark:divide-zinc-800/70">
          {candidates.map((file) => {
            const isSelected = torrent.selectedFileIndex === file.index;
            return (
              <button
                key={file.index}
                onClick={() => onSelectFile(torrent.infoHash, file.index)}
                className={`w-full px-6 py-3.5 flex items-center justify-between gap-4 text-left transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-amber-500/10'
                    : 'hover:bg-zinc-50 dark:hover:bg-zinc-800/50'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <Film className="w-4 h-4 text-zinc-400 shrink-0" />
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100 truncate">
                      {file.name}
                    </p>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5 flex items-center gap-1.5">
                      <span className="font-mono tabular-nums">{formatBytes(file.length)}</span>
                      <span aria-hidden="true">·</span>
                      <span>{file.extension.replace('.', '').toUpperCase() || 'FILE'}</span>
                      {file.compatibility !== 'native' && file.isVideo && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-amber-600 dark:text-amber-400">
                            Compatibility stream
                          </span>
                        </>
                      )}
                    </p>
                  </div>
                </div>
                <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-600 dark:text-amber-400 shrink-0">
                  <Play className="w-3.5 h-3.5 fill-current" />
                  Play
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
