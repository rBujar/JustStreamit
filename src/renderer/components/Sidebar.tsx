import React from 'react';
import { Home, PlayCircle, Library, Download, Settings } from 'lucide-react';
import type { NavSection, StorageStats } from '../../shared/types.js';
import { formatBytes } from '../../shared/format.js';

interface SidebarProps {
  activeSection: NavSection;
  onSelect: (section: NavSection) => void;
  activeDownloadCount: number;
  hasActiveStream: boolean;
  storage: StorageStats | null;
}

const NAV_ITEMS: Array<{ id: NavSection; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'streaming', label: 'Streaming', icon: PlayCircle },
  { id: 'library', label: 'Library', icon: Library },
  { id: 'downloads', label: 'Active Downloads', icon: Download },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export const Sidebar: React.FC<SidebarProps> = ({
  activeSection,
  onSelect,
  activeDownloadCount,
  hasActiveStream,
  storage,
}) => {
  const cacheUsed = storage?.cacheUsedBytes ?? 0;
  const cacheLimit = storage?.cacheLimitBytes ?? 1;
  const cachePercent = Math.min(100, (cacheUsed / Math.max(1, cacheLimit)) * 100);

  return (
    <aside className="w-[240px] shrink-0 hidden md:flex flex-col border-r border-zinc-200 dark:border-zinc-800/80 bg-white dark:bg-[#0E1014]">
      {/* Brand mark */}
      <div className="h-16 px-6 flex items-center gap-3 app-drag-region">
        <div className="w-7 h-7 rounded-lg bg-amber-500 flex items-center justify-center shrink-0">
          <svg
            viewBox="0 0 24 24"
            fill="none"
            className="w-4 h-4 text-zinc-950"
            aria-hidden="true"
          >
            <path
              d="M6.5 5.5L18.5 12L6.5 18.5V5.5Z"
              fill="currentColor"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinejoin="round"
            />
          </svg>
        </div>
        <span
          className="text-lg font-bold tracking-tight text-zinc-900 dark:text-zinc-100 whitespace-nowrap"
          style={{ fontFamily: 'var(--font-display)' }}
        >
          JustStreamIt
        </span>
      </div>

      {/* Navigation */}
      <nav className="flex-1 px-3 py-4 space-y-1" aria-label="Primary">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeSection === item.id;
          return (
            <button
              key={item.id}
              onClick={() => onSelect(item.id)}
              className={`w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                active
                  ? 'bg-amber-500/12 text-amber-700 dark:text-amber-400'
                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800/50'
              }`}
            >
              <span className="flex items-center gap-3 min-w-0">
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </span>
              {item.id === 'downloads' && activeDownloadCount > 0 && (
                <span className="font-mono tabular-nums text-xs text-zinc-500 dark:text-zinc-400">
                  {activeDownloadCount}
                </span>
              )}
              {item.id === 'streaming' && hasActiveStream && !active && (
                <span className="text-[11px] font-medium text-amber-600 dark:text-amber-400">Live</span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Subtle streaming cache readout */}
      <div className="px-5 py-4 border-t border-zinc-200 dark:border-zinc-800/70">
        <div className="flex items-center justify-between text-xs text-zinc-500 dark:text-zinc-400">
          <span>Stream Cache</span>
          <span className="font-mono tabular-nums">
            {formatBytes(cacheUsed, 0)} / {formatBytes(cacheLimit, 0)}
          </span>
        </div>
        <div className="mt-2 h-1 w-full rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
          <div
            className="h-full bg-amber-500 transition-all duration-300"
            style={{ width: `${Math.max(cacheUsed > 0 ? 2 : 0, cachePercent)}%` }}
          />
        </div>
        <p className="mt-2 text-[11px] text-zinc-500 dark:text-zinc-500 truncate">
          {storage?.ffmpegAvailable ? 'FFmpeg compatibility ready' : 'Direct playback mode'}
        </p>
      </div>
    </aside>
  );
};
