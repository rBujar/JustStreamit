import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Play,
  Pause,
  Users,
  ArrowDown,
  ArrowUp,
  FolderOpen,
  AlertCircle,
  Loader2,
  Trash2,
  HardDrive,
} from 'lucide-react';
import type {
  AppSettings,
  LibraryEntry,
  MediaProbeInfo,
  StorageStats,
  StreamMode,
  SubtitleTrackOption,
  TorrentSummary,
} from '../../shared/types.js';
import {
  decodeSubtitleBytes,
  inferSubtitleLabel,
  MAX_SUBTITLE_FILE_BYTES,
  parseSubtitleCues,
  type SubtitleCue,
} from '../../shared/subtitles.js';
import { isSubtitleFilename } from '../../shared/validators.js';
import {
  cleanMediaTitle,
  formatBytes,
  formatETA,
  formatPercent,
  formatSpeed,
} from '../../shared/format.js';
import { VideoPlayer } from '../../player/VideoPlayer.js';
import { streamioClient } from '../services/streamioClient.js';
import { TorrentInputBar } from './TorrentInputBar.js';

import POSTER_IMAGE from '../../assets/images/streamio_poster_artwork_1798628406479.jpg';

interface StreamingViewProps {
  torrent: TorrentSummary | null;
  libraryEntry: LibraryEntry | null;
  settings: AppSettings;
  storage: StorageStats | null;
  onStreamMagnet: (magnetURI: string) => Promise<void>;
  onImportTorrentFile: (file?: File) => Promise<void>;
  onOpenFileSelector: (torrent: TorrentSummary) => void;
  onPauseToggle: (torrent: TorrentSummary) => void;
  onRemoveTorrent: (torrent: TorrentSummary, deleteData: boolean) => Promise<void> | void;
  onSeekByteOffset: (infoHash: string, fileIndex: number, byteOffset: number) => void;
  onUpdateSettings: (partial: Partial<AppSettings>) => Promise<void> | void;
  onProgressUpdate: (infoHash: string, fileIndex: number, fileName: string, position: number, duration: number) => void;
}

export const StreamingView: React.FC<StreamingViewProps> = ({
  torrent,
  libraryEntry,
  settings,
  storage,
  onStreamMagnet,
  onImportTorrentFile,
  onOpenFileSelector,
  onPauseToggle,
  onRemoveTorrent,
  onSeekByteOffset,
  onUpdateSettings,
  onProgressUpdate,
}) => {
  const [playerActive, setPlayerActive] = useState(false);
  const [streamMode, setStreamMode] = useState<StreamMode>('direct');
  const [seekOffsetSec, setSeekOffsetSec] = useState(0);
  const [activeStream, setActiveStream] = useState<{ url: string; offsetSec: number } | null>(null);
  const [streamSwitching, setStreamSwitching] = useState(false);
  const [streamRetryNonce, setStreamRetryNonce] = useState(0);
  const [probe, setProbe] = useState<MediaProbeInfo | null>(null);
  const [probeFinished, setProbeFinished] = useState(false);
  const [selectedAudioIndex, setSelectedAudioIndex] = useState<number>(0);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [isRemoving, setIsRemoving] = useState(false);
  const [hlsError, setHlsError] = useState<string | null>(null);
  const [uploadedSubtitles, setUploadedSubtitles] = useState<SubtitleTrackOption[]>([]);
  const [activeSubtitleId, setActiveSubtitleId] = useState<string | null>(null);
  const [activeSubtitleCues, setActiveSubtitleCues] = useState<SubtitleCue[]>([]);
  const [subtitleLoading, setSubtitleLoading] = useState(false);
  const [subtitleError, setSubtitleError] = useState<string | null>(null);
  const [subtitleStatusNote, setSubtitleStatusNote] = useState<string | null>(null);
  const [subtitleTimingOffsetSec, setSubtitleTimingOffsetSec] = useState(0);
  const subtitleLoadReqRef = useRef(0);
  const liveSubTimerRef = useRef<number | null>(null);
  const activeLiveSubRef = useRef<{ infoHash: string; fileIndex: number; subtitleIndex: number } | null>(null);
  const probeWasCompleteRef = useRef(false);
  const midDownloadReprobedRef = useRef(false);
  const currentPlaybackTimeRef = useRef(0);
  const userOverrodeModeRef = useRef(false);
  const activeHlsSessionIdRef = useRef<string | null>(null);

  const stopLiveSubPolling = (notifyBackend = true) => {
    if (liveSubTimerRef.current !== null) {
      window.clearTimeout(liveSubTimerRef.current);
      liveSubTimerRef.current = null;
    }
    const active = activeLiveSubRef.current;
    activeLiveSubRef.current = null;
    if (notifyBackend && active) {
      streamioClient
        .stopLiveEmbeddedSubtitle(active.infoHash, active.fileIndex, active.subtitleIndex)
        .catch(() => undefined);
    }
  };

  const selectedFile = useMemo(() => {
    if (!torrent || !torrent.metadataReady) return null;
    if (torrent.selectedFileIndex !== null && torrent.files[torrent.selectedFileIndex]) {
      return torrent.files[torrent.selectedFileIndex]!;
    }
    // Always pick the largest video file as fallback so Sample.mp4 isn't accidentally chosen
    return [...torrent.videoFiles].sort((a, b) => b.length - a.length)[0] ?? null;
  }, [torrent]);

  // Reset playback state ONLY when the selected torrent or file actually changes
  useEffect(() => {
    if (activeHlsSessionIdRef.current) {
      streamioClient.stopHlsSession(activeHlsSessionIdRef.current).catch(() => undefined);
      activeHlsSessionIdRef.current = null;
    }
    setPlayerActive(false);
    setConfirmRemove(false);
    setIsRemoving(false);
    setProbe(null);
    setProbeFinished(false);
    setSelectedAudioIndex(0);
    setSeekOffsetSec(0);
    setActiveStream(null);
    setStreamSwitching(false);
    setHlsError(null);
    stopLiveSubPolling(true);
    setUploadedSubtitles([]);
    setActiveSubtitleId(null);
    setActiveSubtitleCues([]);
    setSubtitleLoading(false);
    setSubtitleError(null);
    setSubtitleStatusNote(null);
    setSubtitleTimingOffsetSec(0);
    subtitleLoadReqRef.current += 1;
    probeWasCompleteRef.current = false;
    midDownloadReprobedRef.current = false;
    currentPlaybackTimeRef.current = 0;
    userOverrodeModeRef.current = false;

    if (
      selectedFile &&
      selectedFile.compatibility !== 'native' &&
      settings.enableTranscoding &&
      storage?.ffmpegAvailable
    ) {
      // Safe default for non-native containers (.mkv, .avi, .mov) until ffprobe confirms H.264 8-bit
      setStreamMode('transcode');
    } else {
      setStreamMode('direct');
    }
  }, [torrent?.infoHash, selectedFile?.index]);

  // Cleanup HLS session and live subtitle extractor when leaving the Streaming view
  useEffect(() => {
    return () => {
      stopLiveSubPolling(true);
      if (activeHlsSessionIdRef.current) {
        streamioClient.stopHlsSession(activeHlsSessionIdRef.current).catch(() => undefined);
        activeHlsSessionIdRef.current = null;
      }
    };
  }, []);

  // Probe codecs once enough opening bytes are available, retry once mid-download if the header
  // probe missed codec/duration info, and re-probe once complete for late embedded tracks.
  const isSelectedFileComplete = Boolean(
    selectedFile &&
      (selectedFile.progress >= 0.999 ||
        (selectedFile.length > 0 && selectedFile.downloaded >= selectedFile.length))
  );
  const hasPartialHeaderBytes = Boolean(selectedFile && selectedFile.progress >= 0.05);
  useEffect(() => {
    if (!torrent || !selectedFile || !torrent.readyToPlay) return;
    const needsInitialProbe = !probeFinished;
    const needsMidReprobe =
      probeFinished &&
      !isSelectedFileComplete &&
      hasPartialHeaderBytes &&
      !midDownloadReprobedRef.current &&
      (!probe || (!probe.videoCodec && !probe.duration));
    const needsCompleteReprobe = probeFinished && isSelectedFileComplete && !probeWasCompleteRef.current;
    if (!needsInitialProbe && !needsMidReprobe && !needsCompleteReprobe) return;

    let cancelled = false;
    const probingComplete = isSelectedFileComplete;
    if (needsMidReprobe) midDownloadReprobedRef.current = true;
    streamioClient
      .probeMedia(torrent.infoHash, selectedFile.index)
      .then((info) => {
        if (cancelled) return;
        setProbe(info);
        setProbeFinished(true);
        if (probingComplete) probeWasCompleteRef.current = true;
        if (needsInitialProbe || (needsMidReprobe && info.videoCodec)) {
          if (typeof info.audioStreamIndex === 'number') {
            setSelectedAudioIndex(info.audioStreamIndex);
          }
          if (!userOverrodeModeRef.current && settings.enableTranscoding && info.ffmpegAvailable) {
            setStreamMode(info.recommendedMode);
          }
        }
      })
      .catch(() => {
        if (!cancelled) {
          setProbeFinished(true);
          if (probingComplete) probeWasCompleteRef.current = true;
        }
      });
    return () => {
      cancelled = true;
    };
  }, [
    torrent?.infoHash,
    torrent?.readyToPlay,
    selectedFile?.index,
    isSelectedFileComplete,
    hasPartialHeaderBytes,
    probe,
    probeFinished,
    settings.enableTranscoding,
  ]);

  // Auto-start playback once buffered (briefly waiting for probe when transcoding is available
  // so HEVC/10-bit files don't flash black video before switching to H.264 transcode).
  useEffect(() => {
    if (
      torrent &&
      selectedFile &&
      torrent.readyToPlay &&
      settings.autoPlayWhenReady &&
      !playerActive &&
      !torrent.paused &&
      (probeFinished || !storage?.ffmpegAvailable)
    ) {
      setPlayerActive(true);
    }
  }, [
    torrent?.readyToPlay,
    torrent?.infoHash,
    torrent?.paused,
    selectedFile?.index,
    settings.autoPlayWhenReady,
    playerActive,
    probeFinished,
    storage?.ffmpegAvailable,
  ]);

  // Resolve real streaming URL: direct HTTP Byte-Range for native MP4/WebM,
  // or a synchronized FFmpeg MPEG-TS HLS session for remux/transcode.
  useEffect(() => {
    if (!torrent || !selectedFile || !playerActive) {
      setActiveStream(null);
      setStreamSwitching(false);
      return;
    }
    let cancelled = false;
    setHlsError(null);

    if ((streamMode === 'remux' || streamMode === 'transcode') && storage?.ffmpegAvailable) {
      setStreamSwitching(true);
      streamioClient
        .startHlsSession(
          torrent.infoHash,
          selectedFile.index,
          streamMode,
          seekOffsetSec,
          selectedAudioIndex
        )
        .then((session) => {
          if (cancelled) {
            streamioClient.stopHlsSession(session.sessionId).catch(() => undefined);
            return;
          }
          activeHlsSessionIdRef.current = session.sessionId;
          setActiveStream({ url: session.playlistUrl, offsetSec: session.startTimeSec });
          setStreamSwitching(false);
        })
        .catch((err) => {
          if (cancelled) return;
          const msg = err instanceof Error ? err.message : 'Unable to start synchronized stream.';
          if (msg.toLowerCase().includes('superseded')) return;
          setStreamSwitching(false);
          setHlsError(msg);
          setActiveStream(null);
        });
    } else {
      if (activeHlsSessionIdRef.current) {
        streamioClient.stopHlsSession(activeHlsSessionIdRef.current).catch(() => undefined);
        activeHlsSessionIdRef.current = null;
      }
      setStreamSwitching(true);
      streamioClient
        .getStreamUrl(torrent.infoHash, selectedFile.index, 'direct', 0, selectedAudioIndex)
        .then((url) => {
          if (!cancelled) {
            setActiveStream({ url, offsetSec: 0 });
            setStreamSwitching(false);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setActiveStream(null);
            setStreamSwitching(false);
          }
        });
    }

    return () => {
      cancelled = true;
    };
  }, [
    torrent?.infoHash,
    selectedFile?.index,
    streamMode,
    seekOffsetSec,
    playerActive,
    selectedAudioIndex,
    storage?.ffmpegAvailable,
    streamRetryNonce,
  ]);

  const handleSwitchMode = (nextMode: StreamMode, atTimeSec?: number) => {
    userOverrodeModeRef.current = true;
    setStreamMode(nextMode);
    if (
      nextMode !== 'direct' &&
      typeof atTimeSec === 'number' &&
      Number.isFinite(atTimeSec) &&
      atTimeSec > 0 &&
      selectedFile &&
      isSelectedFileComplete
    ) {
      setSeekOffsetSec(Math.floor(atTimeSec));
    } else {
      setSeekOffsetSec(0);
    }
  };

  // Assemble unified subtitle track list: local uploads, torrent sidecar files, and embedded streams
  const subtitleTracks = useMemo<SubtitleTrackOption[]>(() => {
    const list: SubtitleTrackOption[] = [...uploadedSubtitles];
    if (torrent && torrent.metadataReady) {
      const videoStem = (selectedFile?.name ?? '').replace(/\.[^.]+$/, '').toLowerCase();
      const sidecars = torrent.files
        .filter((f) => f.isSubtitle)
        .sort((a, b) => {
          const aMatch = videoStem && a.name.toLowerCase().includes(videoStem) ? 0 : 1;
          const bMatch = videoStem && b.name.toLowerCase().includes(videoStem) ? 0 : 1;
          return aMatch - bMatch || a.name.localeCompare(b.name);
        });
      sidecars.forEach((f, idx) => {
        const inferred = inferSubtitleLabel(f.name, idx);
        list.push({
          id: `torrent:${f.index}`,
          source: 'torrent',
          label: inferred.label,
          language: inferred.language,
          format: f.extension.replace(/^\./, '') || 'srt',
          isDefault: false,
          supported: true,
          fileIndex: f.index,
        });
      });
    }
    if (probe?.subtitleTracks) {
      probe.subtitleTracks.forEach((s) => {
        const baseLabel = s.title || (s.language ? s.language.toUpperCase() : `Track ${s.index + 1}`);
        list.push({
          id: `embedded:${s.index}`,
          source: 'embedded',
          label: s.isForced ? `${baseLabel} (Forced)` : baseLabel,
          language: s.language,
          format: s.codec,
          isDefault: s.isDefault,
          supported: !s.isImageBased,
          unsupportedReason: s.isImageBased ? 'Image-based subtitle format is not supported as text.' : undefined,
          streamIndex: s.index,
        });
      });
    }
    return list;
  }, [probe?.subtitleTracks, selectedFile?.name, torrent, uploadedSubtitles]);

  const handleSelectSubtitle = async (trackId: string | null) => {
    const reqId = ++subtitleLoadReqRef.current;
    stopLiveSubPolling(true);
    setSubtitleError(null);
    setSubtitleStatusNote(null);
    if (!trackId) {
      setActiveSubtitleId(null);
      setActiveSubtitleCues([]);
      setSubtitleLoading(false);
      return;
    }

    const track = subtitleTracks.find((t) => t.id === trackId);
    if (!track || !track.supported) return;

    if (track.source === 'upload' && track.cuesText) {
      const cues = parseSubtitleCues(track.cuesText, track.format ?? undefined);
      setActiveSubtitleId(track.id);
      setActiveSubtitleCues(cues);
      setSubtitleLoading(false);
      return;
    }

    if (!torrent || !selectedFile) return;

    if (track.source === 'embedded' && typeof track.streamIndex === 'number') {
      const infoHash = torrent.infoHash;
      const fileIndex = selectedFile.index;
      const subtitleIndex = track.streamIndex;
      setActiveSubtitleId(track.id);
      setSubtitleLoading(true);
      activeLiveSubRef.current = { infoHash, fileIndex, subtitleIndex };

      const pollOnce = async (isInitial: boolean) => {
        try {
          const result = await streamioClient.getLiveEmbeddedSubtitle(infoHash, fileIndex, subtitleIndex);
          if (subtitleLoadReqRef.current !== reqId) return;
          const cues = parseSubtitleCues(result.vtt, 'vtt');
          if (cues.length > 0) {
            setActiveSubtitleCues(cues);
          }
          if (isInitial) setSubtitleLoading(false);

          if (result.status === 'extracting') {
            setSubtitleStatusNote(
              cues.length > 0
                ? `Live captions (${cues.length} lines loaded) · updating as video downloads`
                : 'Extracting captions live as the video downloads…'
            );
            liveSubTimerRef.current = window.setTimeout(() => {
              void pollOnce(false);
            }, 2000);
            return;
          }

          activeLiveSubRef.current = null;
          setSubtitleStatusNote(null);
          if (result.status === 'error') {
            if (cues.length === 0) {
              setActiveSubtitleId(null);
              setActiveSubtitleCues([]);
            }
            setSubtitleError(result.error || 'Unable to extract embedded subtitle track.');
          } else if (cues.length === 0) {
            setSubtitleError('This subtitle track did not contain any readable text lines.');
          }
        } catch (err) {
          if (subtitleLoadReqRef.current !== reqId) return;
          activeLiveSubRef.current = null;
          setSubtitleLoading(false);
          setSubtitleStatusNote(null);
          setActiveSubtitleId(null);
          setActiveSubtitleCues([]);
          setSubtitleError(err instanceof Error ? err.message : 'Unable to load embedded subtitle track.');
        }
      };

      void pollOnce(true);
      return;
    }

    setActiveSubtitleId(track.id);
    setSubtitleLoading(true);
    try {
      const vtt =
        track.source === 'torrent' && typeof track.fileIndex === 'number'
          ? await streamioClient.getTorrentSubtitle(torrent.infoHash, track.fileIndex)
          : '';
      if (subtitleLoadReqRef.current !== reqId) return;
      const cues = parseSubtitleCues(vtt, 'vtt');
      if (cues.length === 0) {
        setActiveSubtitleCues([]);
        setSubtitleError('This subtitle track did not contain any readable text lines.');
      } else {
        setActiveSubtitleCues(cues);
      }
    } catch (err) {
      if (subtitleLoadReqRef.current !== reqId) return;
      setActiveSubtitleId(null);
      setActiveSubtitleCues([]);
      setSubtitleError(err instanceof Error ? err.message : 'Unable to load subtitle track.');
    } finally {
      if (subtitleLoadReqRef.current === reqId) setSubtitleLoading(false);
    }
  };

  // Once the video finishes downloading while an embedded subtitle is live-streaming,
  // do a final pass to lock in and cache the complete track cleanly.
  useEffect(() => {
    if (!isSelectedFileComplete || !activeLiveSubRef.current || !activeSubtitleId) return;
    if (!activeSubtitleId.startsWith('embedded:')) return;
    void handleSelectSubtitle(activeSubtitleId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSelectedFileComplete]);

  const handleUploadSubtitleFile = async (file: File) => {
    stopLiveSubPolling(true);
    setSubtitleError(null);
    setSubtitleStatusNote(null);
    if (!isSubtitleFilename(file.name)) {
      setSubtitleError('Unsupported subtitle file. Choose an .srt, .vtt, .ass, or .ssa file.');
      return;
    }
    if (file.size > MAX_SUBTITLE_FILE_BYTES) {
      setSubtitleError('This subtitle file is larger than the 2 MB limit.');
      return;
    }
    try {
      const buf = await file.arrayBuffer();
      const rawText = decodeSubtitleBytes(new Uint8Array(buf));
      const format = file.name.split('.').pop()?.toLowerCase() ?? 'srt';
      const cues = parseSubtitleCues(rawText, format);
      if (cues.length === 0) {
        setSubtitleError('No readable subtitle lines were found in this file.');
        return;
      }
      const id = `upload:${Date.now()}:${Math.random().toString(36).slice(2, 7)}`;
      const inferred = inferSubtitleLabel(file.name, uploadedSubtitles.length);
      const option: SubtitleTrackOption = {
        id,
        source: 'upload',
        label: inferred.label,
        language: inferred.language,
        format,
        isDefault: false,
        supported: true,
        cuesText: rawText,
      };
      setUploadedSubtitles((prev) => [option, ...prev]);
      setActiveSubtitleId(id);
      setActiveSubtitleCues(cues);
      setSubtitleLoading(false);
    } catch {
      setSubtitleError('Unable to read the selected subtitle file.');
    }
  };

  if (!torrent) {
    return (
      <div className="space-y-6 pb-12">
        <div>
          <h1 className="text-2xl font-semibold text-zinc-900 dark:text-zinc-100">Streaming</h1>
          <p className="text-sm text-zinc-500 dark:text-zinc-400 mt-1">
            Add a magnet link or .torrent file to begin real-time progressive playback.
          </p>
        </div>
        <TorrentInputBar
          onStreamMagnet={onStreamMagnet}
          onImportTorrentFile={onImportTorrentFile}
        />
        <div className="rounded-xl border border-zinc-200 dark:border-zinc-800/80 bg-white dark:bg-[#12141A] p-12 text-center">
          <div className="w-12 h-12 mx-auto rounded-xl bg-zinc-100 dark:bg-zinc-800/80 flex items-center justify-center mb-4">
            <Play className="w-5 h-5 text-zinc-400 ml-0.5" />
          </div>
          <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
            No active stream selected
          </p>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1 max-w-sm mx-auto">
            Your live video player, swarm peer count, download speeds, and piece buffer map appear here as soon as you start a torrent.
          </p>
        </div>
      </div>
    );
  }

  const displayName = selectedFile ? cleanMediaTitle(selectedFile.name) : cleanMediaTitle(torrent.name);
  const canSeekInCompatMode = Boolean(isSelectedFileComplete && probe?.duration);

  return (
    <div className="space-y-6 pb-12">
      {/* Header row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-semibold text-zinc-900 dark:text-zinc-100 truncate">
            {displayName}
          </h1>
          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400 flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>{torrent.statusMessage}</span>
            {selectedFile && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">{formatBytes(selectedFile.length)}</span>
                <span aria-hidden="true">·</span>
                <span>{selectedFile.extension.replace('.', '').toUpperCase()}</span>
              </>
            )}
            {probe?.width && probe?.height && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  {probe.width}x{probe.height}
                </span>
              </>
            )}
            {probe?.videoCodec && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono">{probe.videoCodec.toUpperCase()}</span>
              </>
            )}
            {probe?.audioCodec && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono">{probe.audioCodec.toUpperCase()}</span>
              </>
            )}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {torrent.videoFiles.length > 1 && (
            <button
              onClick={() => onOpenFileSelector(torrent)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium text-zinc-700 dark:text-zinc-200 bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 transition-colors cursor-pointer whitespace-nowrap"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              Files ({torrent.videoFiles.length})
            </button>
          )}
          <button
            onClick={() => onPauseToggle(torrent)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium text-zinc-700 dark:text-zinc-200 bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 transition-colors cursor-pointer whitespace-nowrap"
          >
            {torrent.paused ? (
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
          {!confirmRemove ? (
            <button
              onClick={() => setConfirmRemove(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium text-zinc-500 hover:text-red-500 bg-zinc-100 dark:bg-zinc-800/70 transition-colors cursor-pointer whitespace-nowrap"
              aria-label="Remove torrent"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Remove
            </button>
          ) : (
            <div className="flex items-center gap-1.5">
              <button
                disabled={isRemoving}
                onClick={async () => {
                  setIsRemoving(true);
                  if (activeHlsSessionIdRef.current) {
                    const sid = activeHlsSessionIdRef.current;
                    activeHlsSessionIdRef.current = null;
                    streamioClient.stopHlsSession(sid).catch(() => undefined);
                  }
                  setPlayerActive(false);
                  setActiveStream(null);
                  try {
                    await onRemoveTorrent(torrent, false);
                  } finally {
                    setIsRemoving(false);
                    setConfirmRemove(false);
                  }
                }}
                className="px-2.5 py-2 rounded-lg text-xs font-medium bg-zinc-200 dark:bg-zinc-800 text-zinc-800 dark:text-zinc-200 hover:bg-zinc-300 dark:hover:bg-zinc-700 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
              >
                {isRemoving ? 'Removing…' : 'Keep Files'}
              </button>
              <button
                disabled={isRemoving}
                onClick={async () => {
                  setIsRemoving(true);
                  if (activeHlsSessionIdRef.current) {
                    const sid = activeHlsSessionIdRef.current;
                    activeHlsSessionIdRef.current = null;
                    streamioClient.stopHlsSession(sid).catch(() => undefined);
                  }
                  setPlayerActive(false);
                  setActiveStream(null);
                  try {
                    await onRemoveTorrent(torrent, true);
                  } finally {
                    setIsRemoving(false);
                    setConfirmRemove(false);
                  }
                }}
                className="px-3 py-2 rounded-lg text-xs font-medium bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white transition-colors cursor-pointer whitespace-nowrap"
              >
                {isRemoving ? 'Deleting…' : 'Delete Data'}
              </button>
              <button
                disabled={isRemoving}
                onClick={() => setConfirmRemove(false)}
                className="px-2.5 py-2 rounded-lg text-xs text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 disabled:opacity-50 cursor-pointer"
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Main Player / Pre-buffer Stage */}
      {playerActive && activeStream && selectedFile ? (
        <div className="relative">
          <VideoPlayer
            src={activeStream.url}
            mediaKey={`${torrent.infoHash}:${selectedFile.index}`}
            title={selectedFile.name}
            fileLength={selectedFile.length}
            pieceMap={torrent.pieceMap}
            resumePosition={libraryEntry?.playbackPosition ?? 0}
            autoResume={settings.autoResumePlayback}
            autoPlay={true}
            ffmpegAvailable={Boolean(storage?.ffmpegAvailable)}
            streamMode={streamMode}
            knownDuration={probe?.duration ?? libraryEntry?.duration ?? null}
            seekOffsetSec={activeStream.offsetSec}
            canSeekInCompatMode={canSeekInCompatMode}
            onSwitchMode={handleSwitchMode}
            onRequestCompatSeek={(targetTimeSec) => setSeekOffsetSec(Math.floor(targetTimeSec))}
            onRetryStream={(atTimeSec) => {
              if (canSeekInCompatMode && atTimeSec > 0) {
                setSeekOffsetSec(Math.floor(atTimeSec));
              }
              setStreamRetryNonce((n) => n + 1);
            }}
            onSeekByteOffset={(offset) => onSeekByteOffset(torrent.infoHash, selectedFile.index, offset)}
            onPlaybackTimeChange={(t) => {
              currentPlaybackTimeRef.current = t;
            }}
            onProgressUpdate={(pos, dur) => {
              currentPlaybackTimeRef.current = pos;
              onProgressUpdate(torrent.infoHash, selectedFile.index, selectedFile.name, pos, dur);
            }}
            subtitleTracks={subtitleTracks}
            activeSubtitleId={activeSubtitleId}
            activeSubtitleCues={activeSubtitleCues}
            subtitleLoading={subtitleLoading}
            subtitleError={subtitleError}
            subtitleStatusNote={subtitleStatusNote}
            isVideoComplete={isSelectedFileComplete}
            videoProgressPercent={isSelectedFileComplete ? 100 : Math.min(99, Math.round(selectedFile.progress * 100))}
            subtitleSize={settings.subtitleSize}
            subtitleBackground={settings.subtitleBackground}
            subtitleTimingOffsetSec={subtitleTimingOffsetSec}
            onSelectSubtitle={handleSelectSubtitle}
            onUploadSubtitleFile={handleUploadSubtitleFile}
            onChangeSubtitleSize={(subtitleSize) => onUpdateSettings({ subtitleSize })}
            onChangeSubtitleBackground={(subtitleBackground) => onUpdateSettings({ subtitleBackground })}
            onChangeSubtitleTimingOffset={setSubtitleTimingOffsetSec}
          />
          {streamSwitching && (
            <div className="pointer-events-none absolute inset-0 rounded-xl bg-black/50 flex flex-col items-center justify-center z-10">
              <Loader2 className="w-8 h-8 text-amber-400 animate-spin" />
              <p className="mt-2.5 text-xs font-medium text-zinc-100">Jumping to timestamp…</p>
            </div>
          )}
        </div>
      ) : hlsError ? (
        <div className="relative w-full aspect-video rounded-xl overflow-hidden border border-zinc-200 dark:border-zinc-800/80 bg-[#07080B] flex flex-col items-center justify-center px-6 text-center">
          <AlertCircle className="w-10 h-10 text-red-400 mb-3" />
          <p className="text-base font-semibold text-white">Unable to start compatibility stream</p>
          <p className="mt-1.5 text-sm text-zinc-300 max-w-md">{hlsError}</p>
          <button
            type="button"
            onClick={() => handleSwitchMode('direct', 0)}
            className="mt-4 px-4 py-2 rounded-lg text-xs font-medium bg-zinc-800 hover:bg-zinc-700 text-zinc-100 transition-colors cursor-pointer"
          >
            Try Direct Stream
          </button>
        </div>
      ) : (
        <div className="relative w-full aspect-video rounded-xl overflow-hidden border border-zinc-200 dark:border-zinc-800/80 bg-[#07080B]">
          <img
            src={POSTER_IMAGE}
            alt={displayName}
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover opacity-45"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/55 to-black/40" />

          <div className="absolute inset-0 flex flex-col items-center justify-center px-6 text-center">
            {torrent.status === 'error' ? (
              <>
                <AlertCircle className="w-10 h-10 text-red-400 mb-3" />
                <p className="text-base font-semibold text-white">Unable to stream this torrent</p>
                <p className="mt-1.5 text-sm text-zinc-300 max-w-md">{torrent.statusMessage}</p>
              </>
            ) : torrent.readyToPlay && selectedFile ? (
              <>
                <button
                  onClick={() => setPlayerActive(true)}
                  className="w-16 h-16 rounded-full bg-amber-500 hover:bg-amber-400 text-zinc-950 flex items-center justify-center transition-transform hover:scale-105 cursor-pointer shadow-xl"
                  aria-label="Start playback"
                >
                  <Play className="w-7 h-7 fill-current ml-1" />
                </button>
                <p className="mt-4 text-base font-semibold text-white">Ready to play</p>
                <p className="mt-1 text-xs text-zinc-300 font-mono tabular-nums">
                  {formatBytes(torrent.bufferedBytes)} buffered sequentially · {torrent.numPeers} peers connected
                </p>
              </>
            ) : (
              <>
                <Loader2 className="w-9 h-9 text-amber-400 animate-spin" />
                <p className="mt-4 text-base font-semibold text-white">
                  {torrent.metadataReady ? 'Buffering opening segments' : 'Connecting to torrent swarm'}
                </p>
                <p className="mt-1.5 text-sm text-zinc-300 max-w-md">{torrent.statusMessage}</p>

                {torrent.metadataReady && (
                  <div className="mt-5 w-full max-w-xs">
                    <div className="flex justify-between text-xs font-mono tabular-nums text-zinc-300 mb-1.5">
                      <span>Buffer</span>
                      <span>{Math.round(torrent.bufferPercent * 100)}%</span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-zinc-700/80 overflow-hidden">
                      <div
                        className="h-full bg-amber-500 transition-all duration-300"
                        style={{ width: `${Math.max(2, torrent.bufferPercent * 100)}%` }}
                      />
                    </div>
                  </div>
                )}

                {selectedFile && torrent.downloaded > 0 && (
                  <button
                    onClick={() => setPlayerActive(true)}
                    className="mt-5 px-4 py-2 rounded-lg text-xs font-medium bg-zinc-800/90 hover:bg-zinc-700 text-zinc-100 border border-zinc-600/60 transition-colors cursor-pointer"
                  >
                    Start Playback Now
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* Real-time Swarm Telemetry Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="rounded-xl border border-zinc-200 dark:border-zinc-800/80 bg-white dark:bg-[#12141A] p-4">
          <p className="text-xs text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
            <ArrowDown className="w-3.5 h-3.5" />
            Download Speed
          </p>
          <p className="mt-1.5 text-lg font-mono font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
            {formatSpeed(torrent.downloadSpeed)}
          </p>
        </div>

        <div className="rounded-xl border border-zinc-200 dark:border-zinc-800/80 bg-white dark:bg-[#12141A] p-4">
          <p className="text-xs text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
            <ArrowUp className="w-3.5 h-3.5" />
            Upload Speed
          </p>
          <p className="mt-1.5 text-lg font-mono font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
            {formatSpeed(torrent.uploadSpeed)}
          </p>
        </div>

        <div className="rounded-xl border border-zinc-200 dark:border-zinc-800/80 bg-white dark:bg-[#12141A] p-4">
          <p className="text-xs text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
            <Users className="w-3.5 h-3.5" />
            Peers / Seeders
          </p>
          <p className="mt-1.5 text-lg font-mono font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
            {torrent.numPeers} <span className="text-zinc-400 text-sm font-normal">/ {torrent.numSeeders}</span>
          </p>
        </div>

        <div className="rounded-xl border border-zinc-200 dark:border-zinc-800/80 bg-white dark:bg-[#12141A] p-4">
          <p className="text-xs text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
            <HardDrive className="w-3.5 h-3.5" />
            Downloaded
          </p>
          <p className="mt-1.5 text-lg font-mono font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
            {formatPercent(torrent.progress)}
          </p>
        </div>

        <div className="rounded-xl border border-zinc-200 dark:border-zinc-800/80 bg-white dark:bg-[#12141A] p-4 col-span-2 lg:col-span-1">
          <p className="text-xs text-zinc-500 dark:text-zinc-400">Buffer / ETA</p>
          <p className="mt-1.5 text-lg font-mono font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
            {Math.round(torrent.bufferPercent * 100)}%{' '}
            <span className="text-zinc-400 text-sm font-normal">· {formatETA(torrent.timeRemaining)}</span>
          </p>
        </div>
      </div>

      {/* Piece availability map */}
      {torrent.pieceMap.length > 0 && (
        <div className="rounded-xl border border-zinc-200 dark:border-zinc-800/80 bg-white dark:bg-[#12141A] p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div>
              <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                Sequential Piece Map
              </h3>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5 font-mono tabular-nums">
                {torrent.pieceCount} pieces · {formatBytes(torrent.pieceLength)} per piece ·{' '}
                {torrent.isTemporaryCache ? 'Temporary cache' : 'Saved download'}
              </p>
            </div>
            <div className="flex items-center gap-4 text-xs text-zinc-500 dark:text-zinc-400">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-amber-500" />
                Downloaded
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-amber-500/35" />
                Prioritized
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-zinc-200 dark:bg-zinc-800" />
                Pending
              </span>
            </div>
          </div>

          <div className="flex h-4 w-full rounded-md overflow-hidden gap-px bg-zinc-100 dark:bg-zinc-900">
            {torrent.pieceMap.map((bucket, idx) => (
              <div
                key={idx}
                className="flex-1 h-full transition-colors duration-300"
                style={{
                  backgroundColor:
                    bucket.ratio >= 0.99
                      ? '#E59E3C'
                      : bucket.ratio > 0
                        ? 'rgba(229, 158, 60, 0.5)'
                        : bucket.priority
                          ? 'rgba(229, 158, 60, 0.22)'
                          : 'transparent',
                }}
              />
            ))}
          </div>

          {selectedFile && storage?.ffmpegAvailable && (
            <div className="mt-4 pt-4 border-t border-zinc-200 dark:border-zinc-800/70 flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Playback pipeline:{' '}
                <span className="text-zinc-900 dark:text-zinc-200 font-medium">
                  {streamMode === 'transcode'
                    ? 'Live H.264 + AAC transcode (universal playback)'
                    : streamMode === 'remux'
                      ? 'Live container remux (fast H.264 copy)'
                      : 'Direct HTTP Byte-Range stream'}
                </span>
                {probe?.reason && streamMode !== 'direct' && (
                  <span className="text-zinc-400"> · {probe.reason}</span>
                )}
              </p>
              <div className="flex flex-wrap items-center gap-4">
                {probe?.audioTracks && probe.audioTracks.length > 1 && (
                  <label className="inline-flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
                    <span>Audio</span>
                    <select
                      value={selectedAudioIndex}
                      onChange={(e) => {
                        const idx = Number.parseInt(e.target.value, 10);
                        setSelectedAudioIndex(idx);
                        if (isSelectedFileComplete && currentPlaybackTimeRef.current > 1) {
                          setSeekOffsetSec(Math.floor(currentPlaybackTimeRef.current));
                        }
                        if (streamMode === 'direct' && storage?.ffmpegAvailable) {
                          userOverrodeModeRef.current = true;
                          setStreamMode(probe.canRemuxVideo ? 'remux' : 'transcode');
                        }
                      }}
                      className="px-2 py-1 rounded-md bg-zinc-100 dark:bg-zinc-800 border border-zinc-300 dark:border-zinc-700 text-xs text-zinc-900 dark:text-zinc-100 outline-none cursor-pointer"
                    >
                      {probe.audioTracks.map((track) => {
                        const parts = [
                          track.title || (track.language ? track.language.toUpperCase() : `Track ${track.index + 1}`),
                          track.codec ? track.codec.toUpperCase() : null,
                          track.channels ? `${track.channels}ch` : null,
                        ].filter(Boolean);
                        return (
                          <option key={track.index} value={track.index}>
                            {parts.join(' · ')}
                          </option>
                        );
                      })}
                    </select>
                  </label>
                )}
                <div className="flex items-center gap-3">
                  {(['direct', 'remux', 'transcode'] as StreamMode[]).map((modeOption) => (
                    <button
                      key={modeOption}
                      onClick={() => handleSwitchMode(modeOption)}
                      className={`text-xs font-medium transition-colors cursor-pointer ${
                        streamMode === modeOption
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100'
                      }`}
                    >
                      {modeOption === 'direct' ? 'Direct' : modeOption === 'remux' ? 'Remux' : 'Transcode'}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
