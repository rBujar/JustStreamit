import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Home, PlayCircle, Library, Download, Settings, AlertCircle, X } from 'lucide-react';
import type {
  AppSettings,
  AppSnapshot,
  LibraryEntry,
  NavSection,
  TorrentSummary,
} from '../shared/types.js';
import { streamioClient } from './services/streamioClient.js';
import { Sidebar } from './components/Sidebar.js';
import { HomeView } from './components/HomeView.js';
import { StreamingView } from './components/StreamingView.js';
import { LibraryView } from './components/LibraryView.js';
import { DownloadsView } from './components/DownloadsView.js';
import { SettingsView } from './components/SettingsView.js';
import { FileSelectorModal } from './components/FileSelectorModal.js';

const DEFAULT_SETTINGS: AppSettings = {
  downloadPath: '',
  cacheLimitMB: 2048,
  maxDownloadSpeedKBps: 0,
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

const MOBILE_NAV: Array<{ id: NavSection; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'streaming', label: 'Stream', icon: PlayCircle },
  { id: 'library', label: 'Library', icon: Library },
  { id: 'downloads', label: 'Active', icon: Download },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export const StreamioApp: React.FC = () => {
  const [snapshot, setSnapshot] = useState<AppSnapshot | null>(null);
  const [activeSection, setActiveSection] = useState<NavSection>('home');
  const [activeInfoHash, setActiveInfoHash] = useState<string | null>(null);
  const [filePickerHash, setFilePickerHash] = useState<string | null>(null);
  const [toastError, setToastError] = useState<string | null>(null);
  const pendingFileSelectionRef = useRef<{ infoHash: string; fileIndex: number } | null>(null);

  const showError = useCallback((message: string) => {
    setToastError(message);
    window.setTimeout(() => setToastError((curr) => (curr === message ? null : curr)), 6000);
  }, []);

  // Load initial snapshot and subscribe to real-time updates
  useEffect(() => {
    let active = true;
    streamioClient
      .getSnapshot()
      .then((snap) => {
        if (active) setSnapshot(snap);
      })
      .catch((err) => {
        if (active) showError(err instanceof Error ? err.message : 'Unable to connect to torrent engine.');
      });

    const unsubscribe = streamioClient.subscribe((next) => {
      if (active) setSnapshot(next);
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [showError]);

  const settings = snapshot?.settings ?? DEFAULT_SETTINGS;
  const torrents = snapshot?.torrents ?? [];
  const library = snapshot?.library ?? [];
  const storage = snapshot?.storage ?? null;

  // Sync Tailwind v4 class-based dark mode on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (settings.theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [settings.theme]);

  const activeTorrent = useMemo(() => {
    if (activeInfoHash) {
      return torrents.find((t) => t.infoHash === activeInfoHash) ?? null;
    }
    return torrents[0] ?? null;
  }, [torrents, activeInfoHash]);

  const filePickerTorrent = useMemo(() => {
    if (!filePickerHash) return null;
    return torrents.find((t) => t.infoHash === filePickerHash) ?? null;
  }, [torrents, filePickerHash]);

  const activeLibraryEntry = useMemo(() => {
    if (!activeTorrent) return null;
    const idx = activeTorrent.selectedFileIndex ?? activeTorrent.videoFiles[0]?.index ?? 0;
    return (
      library.find(
        (e) => e.infoHash.toLowerCase() === activeTorrent.infoHash.toLowerCase() && e.fileIndex === idx
      ) ?? null
    );
  }, [activeTorrent, library]);

  // Auto-select pending library file OR prompt file picker for multi-file torrents
  useEffect(() => {
    if (!activeTorrent || !activeTorrent.metadataReady) return;

    const pending = pendingFileSelectionRef.current;
    if (pending && pending.infoHash.toLowerCase() === activeTorrent.infoHash.toLowerCase()) {
      pendingFileSelectionRef.current = null;
      if (activeTorrent.files[pending.fileIndex] && activeTorrent.selectedFileIndex !== pending.fileIndex) {
        streamioClient.selectFile(activeTorrent.infoHash, pending.fileIndex).catch(() => undefined);
      }
      return;
    }

    if (
      activeTorrent.videoFiles.length > 1 &&
      activeTorrent.selectedFileIndex === null &&
      !filePickerHash
    ) {
      setFilePickerHash(activeTorrent.infoHash);
    }
  }, [activeTorrent?.infoHash, activeTorrent?.metadataReady, activeTorrent?.videoFiles.length, activeTorrent?.selectedFileIndex, filePickerHash]);

  const handleStreamMagnet = async (magnetURI: string) => {
    const added = await streamioClient.addMagnet({
      magnetURI,
      saveMode: settings.keepFilesAfterStream ? 'download' : 'cache',
    });
    setActiveInfoHash(added.infoHash);
    setActiveSection('streaming');
  };

  const handleImportTorrentFile = async (file?: File) => {
    if (!file && streamioClient.pickTorrentFileDialog) {
      const result = await streamioClient.pickTorrentFileDialog();
      if (!result.canceled && result.torrent) {
        setActiveInfoHash(result.torrent.infoHash);
        setActiveSection('streaming');
      }
      return;
    }
    if (!file) return;
    const added = await streamioClient.importTorrentFile(
      file,
      settings.keepFilesAfterStream ? 'download' : 'cache'
    );
    setActiveInfoHash(added.infoHash);
    setActiveSection('streaming');
  };

  const handleSelectFile = async (infoHash: string, fileIndex: number) => {
    try {
      await streamioClient.selectFile(infoHash, fileIndex);
      setFilePickerHash(null);
      setActiveInfoHash(infoHash);
      setActiveSection('streaming');
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to select video file.');
    }
  };

  const handleOpenStream = (infoHash: string) => {
    setActiveInfoHash(infoHash);
    setActiveSection('streaming');
  };

  const handleResumeLibraryEntry = async (entry: LibraryEntry) => {
    try {
      const existing = torrents.find(
        (t) => t.infoHash.toLowerCase() === entry.infoHash.toLowerCase()
      );
      if (existing) {
        if (existing.paused) await streamioClient.resumeTorrent(existing.infoHash);
        if (existing.metadataReady && existing.selectedFileIndex !== entry.fileIndex) {
          await streamioClient.selectFile(existing.infoHash, entry.fileIndex);
        }
        setActiveInfoHash(existing.infoHash);
        setActiveSection('streaming');
        return;
      }

      if (!entry.magnetURI) {
        showError('Magnet link is unavailable for this entry. Re-add the torrent manually.');
        return;
      }

      pendingFileSelectionRef.current = {
        infoHash: entry.infoHash,
        fileIndex: entry.fileIndex,
      };
      const added = await streamioClient.addMagnet({
        magnetURI: entry.magnetURI,
        saveMode: entry.isTemporaryCache ? 'cache' : 'download',
      });
      setActiveInfoHash(added.infoHash);
      setActiveSection('streaming');
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to resume stream.');
    }
  };

  const handlePauseToggle = async (torrent: TorrentSummary) => {
    const nextPaused = !torrent.paused;

    // Optimistic UI update so the Pause/Resume button responds instantaneously
    setSnapshot((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        torrents: prev.torrents.map((t) =>
          t.infoHash === torrent.infoHash
            ? {
                ...t,
                paused: nextPaused,
                status: nextPaused ? 'paused' : t.readyToPlay ? 'streaming' : 'buffering',
                statusMessage: nextPaused ? 'Paused' : 'Resuming peer connections...',
                downloadSpeed: nextPaused ? 0 : t.downloadSpeed,
                uploadSpeed: nextPaused ? 0 : t.uploadSpeed,
                timeRemaining: nextPaused ? null : t.timeRemaining,
              }
            : t
        ),
      };
    });

    try {
      const updated = nextPaused
        ? await streamioClient.pauseTorrent(torrent.infoHash)
        : await streamioClient.resumeTorrent(torrent.infoHash);
      setSnapshot((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          torrents: prev.torrents.map((t) => (t.infoHash === updated.infoHash ? updated : t)),
        };
      });
    } catch (err) {
      // Revert optimistic update if the server request failed
      setSnapshot((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          torrents: prev.torrents.map((t) => (t.infoHash === torrent.infoHash ? torrent : t)),
        };
      });
      showError(err instanceof Error ? err.message : 'Unable to update torrent state.');
    }
  };

  const handleRemoveTorrent = async (infoHash: string, deleteData: boolean) => {
    const targetHash = infoHash.toLowerCase();
    // Optimistically remove from UI immediately so the button responds instantaneously
    setSnapshot((prev) =>
      prev
        ? {
            ...prev,
            torrents: prev.torrents.filter((t) => t.infoHash.toLowerCase() !== targetHash),
          }
        : prev
    );
    if (activeInfoHash?.toLowerCase() === targetHash) setActiveInfoHash(null);
    if (filePickerHash?.toLowerCase() === targetHash) setFilePickerHash(null);

    try {
      await streamioClient.removeTorrent(infoHash, deleteData);
    } catch (err) {
      streamioClient
        .getSnapshot()
        .then((snap) => setSnapshot(snap))
        .catch(() => undefined);
      showError(err instanceof Error ? err.message : 'Unable to remove torrent.');
    }
  };

  const handleUpdateSettings = async (partial: Partial<AppSettings>) => {
    try {
      const updated = await streamioClient.updateSettings(partial);
      setSnapshot((prev) => (prev ? { ...prev, settings: updated } : prev));
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to save settings.');
    }
  };

  const handlePickFolder = streamioClient.pickDownloadFolderDialog
    ? async () => {
        const res = await streamioClient.pickDownloadFolderDialog!();
        return res.canceled ? null : res.path ?? null;
      }
    : undefined;

  return (
    <div className="h-screen w-full flex flex-col md:flex-row bg-stone-50 dark:bg-[#0B0C0F] text-zinc-900 dark:text-zinc-100 overflow-hidden">
      <Sidebar
        activeSection={activeSection}
        onSelect={setActiveSection}
        activeDownloadCount={torrents.filter((t) => !t.paused).length}
        hasActiveStream={Boolean(activeTorrent && activeTorrent.readyToPlay)}
        storage={storage}
      />

      {/* Main viewport */}
      <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
        {/* Compact mobile header */}
        <header className="md:hidden h-14 px-4 flex items-center justify-between border-b border-zinc-200 dark:border-zinc-800/80 bg-white dark:bg-[#0E1014] shrink-0">
          <div className="flex items-center gap-2.5">
            <img
              src="./assets/aistudio/9fcc54e3-1c9e-4a53-b001-6870872460ee_db425f21.png"
              alt="CineFlow logo"
              className="w-6 h-6 rounded-md object-cover shrink-0"
            />
            <span className="text-base font-bold tracking-tight" style={{ fontFamily: 'var(--font-display)' }}>
              CineFlow
            </span>
          </div>
        </header>

        <main className="flex-1 overflow-y-auto px-5 sm:px-8 lg:px-10 pt-6 sm:pt-8">
          <div className="max-w-6xl mx-auto">
            {activeSection === 'home' && (
              <HomeView
                torrents={torrents}
                library={library}
                onStreamMagnet={handleStreamMagnet}
                onImportTorrentFile={handleImportTorrentFile}
                onOpenStream={handleOpenStream}
                onResumeLibraryEntry={handleResumeLibraryEntry}
                onNavigateLibrary={() => setActiveSection('library')}
                onNavigateDownloads={() => setActiveSection('downloads')}
              />
            )}

            {activeSection === 'streaming' && (
              <StreamingView
                torrent={activeTorrent}
                libraryEntry={activeLibraryEntry}
                settings={settings}
                storage={storage}
                onStreamMagnet={handleStreamMagnet}
                onImportTorrentFile={handleImportTorrentFile}
                onOpenFileSelector={(t) => setFilePickerHash(t.infoHash)}
                onPauseToggle={handlePauseToggle}
                onRemoveTorrent={(t, deleteData) => handleRemoveTorrent(t.infoHash, deleteData)}
                onSeekByteOffset={(hash, fileIndex, offset) =>
                  streamioClient.notifySeek(hash, fileIndex, offset)
                }
                onUpdateSettings={handleUpdateSettings}
                onProgressUpdate={(infoHash, fileIndex, fileName, playbackPosition, duration) =>
                  streamioClient.updateLibraryProgress({
                    infoHash,
                    fileIndex,
                    fileName,
                    playbackPosition,
                    duration,
                  })
                }
              />
            )}

            {activeSection === 'library' && (
              <LibraryView
                library={library}
                onResumeEntry={handleResumeLibraryEntry}
                onRemoveEntry={(hash, fileIndex) => streamioClient.removeLibraryEntry(hash, fileIndex)}
              />
            )}

            {activeSection === 'downloads' && (
              <DownloadsView
                torrents={torrents}
                onOpenStream={handleOpenStream}
                onPauseToggle={handlePauseToggle}
                onRemoveTorrent={handleRemoveTorrent}
              />
            )}

            {activeSection === 'settings' && (
              <SettingsView
                settings={settings}
                storage={storage}
                onUpdateSettings={handleUpdateSettings}
                onClearCache={() => streamioClient.clearCache()}
                onPickFolder={handlePickFolder}
              />
            )}
          </div>
        </main>

        {/* Mobile bottom nav */}
        <nav
          className="md:hidden h-14 px-2 flex items-center justify-around border-t border-zinc-200 dark:border-zinc-800/80 bg-white dark:bg-[#0E1014] shrink-0"
          aria-label="Mobile navigation"
        >
          {MOBILE_NAV.map((item) => {
            const Icon = item.icon;
            const active = activeSection === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setActiveSection(item.id)}
                className={`flex flex-col items-center justify-center gap-0.5 px-2 py-1 text-[10px] font-medium cursor-pointer ${
                  active ? 'text-amber-600 dark:text-amber-400' : 'text-zinc-500 dark:text-zinc-400'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      {/* Multi-file torrent video picker */}
      {filePickerTorrent && (
        <FileSelectorModal
          torrent={filePickerTorrent}
          onSelectFile={handleSelectFile}
          onClose={() => setFilePickerHash(null)}
        />
      )}

      {/* Error toast */}
      {toastError && (
        <div
          role="alert"
          className="fixed bottom-16 md:bottom-6 right-4 sm:right-6 z-50 max-w-md flex items-start gap-3 px-4 py-3 rounded-xl bg-zinc-950 border border-red-500/40 text-zinc-100 shadow-2xl"
        >
          <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
          <p className="text-xs leading-relaxed flex-1">{toastError}</p>
          <button
            onClick={() => setToastError(null)}
            className="text-zinc-400 hover:text-white cursor-pointer"
            aria-label="Dismiss error"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
};
