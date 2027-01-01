import React, { useCallback, useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  Play,
  Pause,
  Volume2,
  VolumeX,
  Maximize,
  Minimize,
  RotateCcw,
  RotateCw,
  Loader2,
  AlertCircle,
  RefreshCw,
  Subtitles,
} from 'lucide-react';
import type {
  PieceAvailabilityBucket,
  StreamMode,
  SubtitleBackground,
  SubtitleSize,
  SubtitleTrackOption,
} from '../shared/types.js';
import { formatDuration } from '../shared/format.js';
import { findActiveCues, type SubtitleCue } from '../shared/subtitles.js';
import { SubtitleMenu } from './SubtitleMenu.js';

interface VideoPlayerProps {
  src: string;
  mediaKey: string;
  title: string;
  fileLength: number;
  pieceMap: PieceAvailabilityBucket[];
  resumePosition?: number;
  autoResume?: boolean;
  autoPlay?: boolean;
  ffmpegAvailable: boolean;
  streamMode: StreamMode;
  knownDuration?: number | null;
  seekOffsetSec?: number;
  canSeekInCompatMode?: boolean;
  onSwitchMode: (nextMode: StreamMode, atTimeSec?: number) => void;
  onRequestCompatSeek?: (targetTimeSec: number) => void;
  onRetryStream?: (atTimeSec: number) => void;
  onSeekByteOffset: (byteOffset: number) => void;
  onProgressUpdate: (position: number, duration: number) => void;
  onPlaybackTimeChange?: (timeSec: number) => void;
  subtitleTracks?: SubtitleTrackOption[];
  activeSubtitleId?: string | null;
  activeSubtitleCues?: SubtitleCue[];
  subtitleLoading?: boolean;
  subtitleError?: string | null;
  subtitleStatusNote?: string | null;
  isVideoComplete?: boolean;
  videoProgressPercent?: number;
  subtitleSize?: SubtitleSize;
  subtitleBackground?: SubtitleBackground;
  subtitleTimingOffsetSec?: number;
  onSelectSubtitle?: (trackId: string | null) => void;
  onUploadSubtitleFile?: (file: File) => void;
  onChangeSubtitleSize?: (size: SubtitleSize) => void;
  onChangeSubtitleBackground?: (bg: SubtitleBackground) => void;
  onChangeSubtitleTimingOffset?: (offsetSec: number) => void;
}

const PLAYBACK_SPEEDS = [0.5, 1, 1.25, 1.5, 2];

export const VideoPlayer: React.FC<VideoPlayerProps> = ({
  src,
  mediaKey,
  title,
  fileLength,
  pieceMap,
  resumePosition = 0,
  autoResume = true,
  autoPlay = false,
  ffmpegAvailable,
  streamMode,
  knownDuration = null,
  seekOffsetSec = 0,
  canSeekInCompatMode = false,
  onSwitchMode,
  onRequestCompatSeek,
  onRetryStream,
  onSeekByteOffset,
  onProgressUpdate,
  onPlaybackTimeChange,
  subtitleTracks = [],
  activeSubtitleId = null,
  activeSubtitleCues = [],
  subtitleLoading = false,
  subtitleError = null,
  subtitleStatusNote = null,
  isVideoComplete = false,
  videoProgressPercent,
  subtitleSize = 'medium',
  subtitleBackground = 'translucent',
  subtitleTimingOffsetSec = 0,
  onSelectSubtitle,
  onUploadSubtitleFile,
  onChangeSubtitleSize,
  onChangeSubtitleBackground,
  onChangeSubtitleTimingOffset,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const lastSavedRef = useRef<number>(0);
  const resumedMediaKeyRef = useRef<string | null>(null);
  const autoFallbackTriggeredRef = useRef<boolean>(false);
  const desiredPlayingRef = useRef<boolean>(autoPlay);
  const hlsPlaylistEndRef = useRef<number>(0);
  const seekOffsetRef = useRef<number>(seekOffsetSec);
  const loadedMediaKeyRef = useRef<string | null>(null);
  const mediaErrorCountRef = useRef<number>(0);
  const networkErrorCountRef = useRef<number>(0);
  const autoRecoveryCountRef = useRef<number>(0);
  const retryTimerRef = useRef<number | null>(null);

  useEffect(() => {
    seekOffsetRef.current = seekOffsetSec;
  }, [seekOffsetSec]);

  const [isPlaying, setIsPlaying] = useState(false);
  const [localTime, setLocalTime] = useState(0);
  const [nativeDuration, setNativeDuration] = useState(0);
  const [bufferedEnd, setBufferedEnd] = useState(0);
  const [volume, setVolume] = useState(1);
  const [isMuted, setIsMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isBuffering, setIsBuffering] = useState(true);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [compatNotice, setCompatNotice] = useState<string | null>(null);
  const [showResumeBanner, setShowResumeBanner] = useState(false);
  const [showSpeedMenu, setShowSpeedMenu] = useState(false);
  const [showSubtitleMenu, setShowSubtitleMenu] = useState(false);
  const [hoverPercent, setHoverPercent] = useState<number | null>(null);
  const [cueClockTime, setCueClockTime] = useState(0);
  const lastActiveSubtitleIdRef = useRef<string | null>(null);
  const subtitleMenuWrapRef = useRef<HTMLDivElement | null>(null);
  const menuOpenRef = useRef<boolean>(false);

  useEffect(() => {
    if (activeSubtitleId) lastActiveSubtitleIdRef.current = activeSubtitleId;
  }, [activeSubtitleId]);

  useEffect(() => {
    menuOpenRef.current = showSubtitleMenu || showSpeedMenu;
    if (menuOpenRef.current) {
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
      setControlsVisible(true);
    }
  }, [showSubtitleMenu, showSpeedMenu]);

  const isHls = src.includes('.m3u8');
  const isCompatMode = streamMode === 'remux' || streamMode === 'transcode';
  const duration =
    isCompatMode && knownDuration && knownDuration > 0
      ? knownDuration
      : nativeDuration > 0 && Number.isFinite(nativeDuration)
        ? nativeDuration
        : knownDuration && knownDuration > 0
          ? knownDuration
          : 0;
  const currentTime = isCompatMode ? seekOffsetSec + localTime : localTime;

  // Reset per-media resume tracking only when switching to a different video file
  useEffect(() => {
    resumedMediaKeyRef.current = null;
    autoRecoveryCountRef.current = 0;
    setShowResumeBanner(false);
    setNativeDuration(0);
    setBufferedEnd(0);
    hlsPlaylistEndRef.current = 0;
  }, [mediaKey]);

  useEffect(() => {
    if (!compatNotice) return;
    const t = window.setTimeout(() => setCompatNotice(null), 4000);
    return () => window.clearTimeout(t);
  }, [compatNotice]);

  // Attach/detach either hls.js (for MPEG-TS HLS streams) or native <video> (for direct MP4/WebM).
  // Keeps the single <video> element mounted so fullscreen, volume, and rate never reset or blink.
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !src) return;

    setErrorMessage(null);
    setIsBuffering(true);
    setLocalTime(0);
    setBufferedEnd(seekOffsetRef.current);
    hlsPlaylistEndRef.current = 0;
    autoFallbackTriggeredRef.current = false;
    mediaErrorCountRef.current = 0;
    networkErrorCountRef.current = 0;

    // Only reset play/pause intent when loading a different video file,
    // not when seeking or switching audio tracks on the currently loaded video.
    if (loadedMediaKeyRef.current !== mediaKey) {
      loadedMediaKeyRef.current = mediaKey;
      desiredPlayingRef.current = autoPlay;
    }

    if (retryTimerRef.current) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    const applyAudioSettings = () => {
      video.volume = volume;
      video.muted = isMuted;
      video.playbackRate = playbackRate;
      const pitched = video as HTMLVideoElement & { preservesPitch?: boolean };
      if ('preservesPitch' in pitched) pitched.preservesPitch = true;
    };

    const triggerAutoReconnect = (message: string) => {
      if (autoRecoveryCountRef.current < 1 && onRetryStream) {
        autoRecoveryCountRef.current += 1;
        setCompatNotice('Stream interrupted — reconnecting automatically…');
        setIsBuffering(true);
        const resumeAt = isCompatMode ? seekOffsetRef.current + video.currentTime : video.currentTime;
        retryTimerRef.current = window.setTimeout(() => {
          retryTimerRef.current = null;
          onRetryStream(resumeAt);
        }, 600);
        return true;
      }
      setIsBuffering(false);
      setIsPlaying(false);
      setErrorMessage(message);
      return false;
    };

    if (isHls) {
      if (Hls.isSupported()) {
        const hls = new Hls({
          enableWorker: false,
          lowLatencyMode: false,
          startPosition: 0,
          liveSyncDurationCount: 999999,
          maxBufferLength: 30,
          maxMaxBufferLength: 60,
          backBufferLength: 180,
          manifestLoadingTimeOut: 15000,
          levelLoadingTimeOut: 15000,
          fragLoadingTimeOut: 25000,
          manifestLoadingRetryDelay: 1000,
          levelLoadingRetryDelay: 1000,
          fragLoadingRetryDelay: 1000,
          fragLoadingMaxRetry: 6,
          manifestLoadingMaxRetry: 6,
          levelLoadingMaxRetry: 6,
        });
        hlsRef.current = hls;

        hls.on(Hls.Events.FRAG_BUFFERED, () => {
          mediaErrorCountRef.current = 0;
          networkErrorCountRef.current = 0;
          autoRecoveryCountRef.current = 0;
          if (retryTimerRef.current) {
            window.clearTimeout(retryTimerRef.current);
            retryTimerRef.current = null;
          }
        });

        hls.on(Hls.Events.LEVEL_UPDATED, (_evt, data) => {
          const totalDur = data?.details?.totalduration;
          if (typeof totalDur === 'number' && Number.isFinite(totalDur) && totalDur > 0) {
            hlsPlaylistEndRef.current = totalDur;
            setBufferedEnd((prev) => Math.max(prev, seekOffsetRef.current + totalDur));
          }
        });

        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          applyAudioSettings();
          setIsBuffering(false);
          if (desiredPlayingRef.current) {
            video.play().catch(() => {
              if (video.paused) {
                desiredPlayingRef.current = false;
                setIsPlaying(false);
              }
            });
          }
        });

        hls.on(Hls.Events.ERROR, (_evt, data) => {
          if (!data?.fatal) return;
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
            const status = (data as { response?: { code?: number } }).response?.code;
            networkErrorCountRef.current += 1;
            if (status === 404 || networkErrorCountRef.current > 6) {
              triggerAutoReconnect('Compatibility stream expired or was interrupted. Click Retry Playback to restart.');
              return;
            }
            if (retryTimerRef.current) window.clearTimeout(retryTimerRef.current);
            const delayMs = Math.min(3000, 750 * networkErrorCountRef.current);
            retryTimerRef.current = window.setTimeout(() => {
              retryTimerRef.current = null;
              if (hlsRef.current === hls) hls.startLoad();
            }, delayMs);
          } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
            mediaErrorCountRef.current += 1;
            if (mediaErrorCountRef.current === 1) {
              hls.recoverMediaError();
            } else if (mediaErrorCountRef.current === 2) {
              hls.swapAudioCodec();
              hls.recoverMediaError();
            } else {
              triggerAutoReconnect('Audio/video decoder error while playing compatibility stream. Click Retry Playback.');
            }
          } else {
            triggerAutoReconnect('Compatibility stream was interrupted. Retry playback or wait for more peers.');
          }
        });

        hls.loadSource(src);
        hls.attachMedia(video);
      } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
        video.src = src;
        applyAudioSettings();
      } else {
        setErrorMessage('HLS compatibility playback is not supported in this browser.');
      }
    } else {
      video.src = src;
      applyAudioSettings();
    }

    return () => {
      if (retryTimerRef.current) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
    // Intentionally exclude volume/isMuted/playbackRate and seekOffsetSec so audio adjustments
    // never reload the stream and seekOffsetSec updates atomically with src.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src, isHls, mediaKey, autoPlay]);

  // Keep native element volume/rate synchronized without reloading the media source
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.volume = volume;
    video.muted = isMuted;
    video.playbackRate = playbackRate;
    const pitched = video as HTMLVideoElement & { preservesPitch?: boolean };
    if ('preservesPitch' in pitched) pitched.preservesPitch = true;
  }, [volume, isMuted, playbackRate]);

  const scheduleHideControls = useCallback(() => {
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    setControlsVisible(true);
    hideTimerRef.current = window.setTimeout(() => {
      if (videoRef.current && !videoRef.current.paused && !menuOpenRef.current) {
        setControlsVisible(false);
        setShowSpeedMenu(false);
        setShowSubtitleMenu(false);
      }
    }, 2800);
  }, []);

  // Poll video time at 10Hz only while subtitles are active & playing for crisp cue timing
  useEffect(() => {
    if (!activeSubtitleId || activeSubtitleCues.length === 0) return;
    const syncClock = () => {
      const video = videoRef.current;
      if (!video) return;
      const base = isCompatMode ? seekOffsetRef.current : 0;
      setCueClockTime(base + video.currentTime);
    };
    syncClock();
    const id = window.setInterval(syncClock, 100);
    return () => window.clearInterval(id);
  }, [activeSubtitleId, activeSubtitleCues.length, isCompatMode]);

  // Close CC popover when clicking outside it
  useEffect(() => {
    if (!showSubtitleMenu) return;
    const onPointerDown = (e: MouseEvent) => {
      if (subtitleMenuWrapRef.current && !subtitleMenuWrapRef.current.contains(e.target as Node)) {
        setShowSubtitleMenu(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, [showSubtitleMenu]);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    };
  }, []);

  /**
   * Detects the "audio plays, black video screen" case when direct playback encounters an
   * unsupported video codec (HEVC/H.265, 10-bit H.264, MPEG-4/Xvid) with videoWidth === 0.
   * Waits for readyState >= 3 and >1.5s of playback so slow keyframes on seek never trigger false switches.
   */
  const checkForMissingVideoTrack = useCallback(
    (video: HTMLVideoElement) => {
      if (autoFallbackTriggeredRef.current) return;
      if (streamMode === 'transcode') return;
      if (video.readyState < 3 || video.currentTime < 1.5 || video.videoWidth > 0) return;

      if (!ffmpegAvailable) {
        autoFallbackTriggeredRef.current = true;
        setErrorMessage(
          'Audio is decoding, but your browser cannot decode this video codec (such as HEVC/H.265 or 10-bit H.264). Install FFmpeg to enable live video transcoding.'
        );
        return;
      }

      autoFallbackTriggeredRef.current = true;
      setCompatNotice('Unsupported video codec detected — switching to H.264 compatibility stream...');
      onSwitchMode('transcode', isCompatMode ? seekOffsetSec + video.currentTime : video.currentTime);
    },
    [ffmpegAvailable, isCompatMode, onSwitchMode, seekOffsetSec, streamMode]
  );

  const togglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;

    if (!video.paused || desiredPlayingRef.current) {
      desiredPlayingRef.current = false;
      setIsPlaying(false);
      setIsBuffering(false);
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
      setControlsVisible(true);
      video.pause();
    } else {
      desiredPlayingRef.current = true;
      setIsPlaying(true);
      scheduleHideControls();
      const playPromise = video.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => {
          if (!video.paused) return;
          desiredPlayingRef.current = false;
          setIsPlaying(false);
          setControlsVisible(true);
        });
      }
    }
  }, [scheduleHideControls]);

  const toggleMute = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = !video.muted;
    setIsMuted(video.muted);
    scheduleHideControls();
  }, [scheduleHideControls]);

  const toggleFullscreen = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    if (!document.fullscreenElement) {
      el.requestFullscreen().catch(() => undefined);
    } else {
      document.exitFullscreen().catch(() => undefined);
    }
    scheduleHideControls();
  }, [scheduleHideControls]);

  const getLocalSeekableEnd = (video: HTMLVideoElement): number => {
    let maxEnd = hlsPlaylistEndRef.current;
    try {
      if (video.seekable.length > 0) {
        maxEnd = Math.max(maxEnd, video.seekable.end(video.seekable.length - 1));
      }
      if (video.buffered.length > 0) {
        maxEnd = Math.max(maxEnd, video.buffered.end(video.buffered.length - 1));
      }
    } catch {
      // Ignore transient empty TimeRanges
    }
    return maxEnd;
  };

  const seekToTime = useCallback(
    (targetTime: number) => {
      const video = videoRef.current;
      if (!video || !Number.isFinite(duration) || duration <= 0) return;
      const clamped = Math.max(0, Math.min(duration, targetTime));
      const estimatedByte = fileLength > 0 ? Math.floor((clamped / duration) * fileLength) : 0;

      if (isCompatMode) {
        const localSeekableEnd = getLocalSeekableEnd(video);
        const relTarget = clamped - seekOffsetSec;

        // Instant seek inside already-generated HLS segments without restarting the player!
        if (isHls && relTarget >= 0 && relTarget <= Math.max(0, localSeekableEnd - 0.5)) {
          video.currentTime = relTarget;
          setLocalTime(relTarget);
          setCueClockTime(seekOffsetSec + relTarget);
          scheduleHideControls();
          return;
        }

        // Completed file: smoothly jump to exact timestamp on the server
        if (canSeekInCompatMode && onRequestCompatSeek) {
          onRequestCompatSeek(clamped);
          setCueClockTime(clamped);
          scheduleHideControls();
          return;
        }

        // Still downloading & user clicked beyond what has been buffered/transcoded:
        // NEVER set video.currentTime past the edge (which crashes/restarts chunked streams to 0:00).
        onSeekByteOffset(estimatedByte);
        const maxGlobal = seekOffsetSec + localSeekableEnd;
        setCompatNotice(
          maxGlobal > 1
            ? `Still buffering ahead — you can seek up to ${formatDuration(maxGlobal)} right now.`
            : 'Buffering video segments — seeking opens up as playback buffers.'
        );
        scheduleHideControls();
        return;
      }

      // Direct HTTP Byte-Range stream: instant seek anywhere in the torrent
      onSeekByteOffset(estimatedByte);
      video.currentTime = clamped;
      setLocalTime(clamped);
      setCueClockTime(clamped);
      scheduleHideControls();
    },
    [
      canSeekInCompatMode,
      duration,
      fileLength,
      isCompatMode,
      isHls,
      onRequestCompatSeek,
      onSeekByteOffset,
      scheduleHideControls,
      seekOffsetSec,
    ]
  );

  const changeVolume = useCallback(
    (nextVol: number) => {
      const video = videoRef.current;
      const clamped = Math.max(0, Math.min(1, nextVol));
      if (video) {
        video.volume = clamped;
        video.muted = clamped === 0;
      }
      setVolume(clamped);
      setIsMuted(clamped === 0);
      scheduleHideControls();
    },
    [scheduleHideControls]
  );

  const changeSpeed = useCallback(
    (speed: number) => {
      const video = videoRef.current;
      if (video) video.playbackRate = speed;
      setPlaybackRate(speed);
      setShowSpeedMenu(false);
      scheduleHideControls();
    },
    [scheduleHideControls]
  );

  // Keyboard shortcuts while player is mounted and user isn't typing in an input
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)
      ) {
        return;
      }
      if (e.key === 'Escape') {
        setShowSubtitleMenu(false);
        setShowSpeedMenu(false);
        return;
      }
      if (e.code === 'Space' || e.key.toLowerCase() === 'k') {
        e.preventDefault();
        togglePlay();
      } else if (e.key.toLowerCase() === 'f') {
        e.preventDefault();
        toggleFullscreen();
      } else if (e.key.toLowerCase() === 'm') {
        e.preventDefault();
        toggleMute();
      } else if (e.key.toLowerCase() === 'c' && onSelectSubtitle) {
        e.preventDefault();
        if (activeSubtitleId) {
          onSelectSubtitle(null);
        } else {
          const fallbackTrack =
            subtitleTracks.find((t) => t.id === lastActiveSubtitleIdRef.current && t.supported) ??
            subtitleTracks.find((t) => t.supported);
          if (fallbackTrack) onSelectSubtitle(fallbackTrack.id);
        }
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        seekToTime(currentTime + 10);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        seekToTime(currentTime - 10);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        changeVolume(volume + 0.1);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        changeVolume(volume - 0.1);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeSubtitleId,
    changeVolume,
    currentTime,
    isVideoComplete,
    onSelectSubtitle,
    seekToTime,
    subtitleTracks,
    toggleFullscreen,
    toggleMute,
    togglePlay,
    volume,
  ]);

  const handleLoadedMetadata = () => {
    const video = videoRef.current;
    if (!video) return;
    if (!isHls && Number.isFinite(video.duration) && video.duration > 0) {
      setNativeDuration(video.duration);
    }
    setIsBuffering(false);

    if (
      resumedMediaKeyRef.current !== mediaKey &&
      resumePosition > 10 &&
      seekOffsetSec === 0 &&
      (duration === 0 || resumePosition < duration - 15)
    ) {
      resumedMediaKeyRef.current = mediaKey;
      if (autoResume && (!isCompatMode || canSeekInCompatMode)) {
        seekToTime(resumePosition);
      } else if (!autoResume) {
        setShowResumeBanner(true);
      }
    }

    if (autoPlay && desiredPlayingRef.current) {
      video.play().catch(() => {
        if (video.paused) {
          desiredPlayingRef.current = false;
          setIsPlaying(false);
        }
      });
    }
  };

  const handleTimeUpdate = () => {
    const video = videoRef.current;
    if (!video) return;
    setLocalTime(video.currentTime);
    checkForMissingVideoTrack(video);

    if (video.buffered.length > 0) {
      const bufEnd = video.buffered.end(video.buffered.length - 1);
      setBufferedEnd(Math.max(seekOffsetSec + bufEnd, seekOffsetSec + hlsPlaylistEndRef.current));
    }

    const totalCurrent = isCompatMode ? seekOffsetSec + video.currentTime : video.currentTime;
    onPlaybackTimeChange?.(totalCurrent);
    if (activeSubtitleId && activeSubtitleCues.length > 0) {
      setCueClockTime(totalCurrent);
    }
    const now = Date.now();
    if (now - lastSavedRef.current > 4000 && totalCurrent > 1) {
      lastSavedRef.current = now;
      onProgressUpdate(totalCurrent, duration);
    }
  };

  const handleError = () => {
    const video = videoRef.current;
    setIsBuffering(false);
    setIsPlaying(false);

    // Never restart the player by auto-escalating modes if video was already decoding cleanly
    if (video && video.videoWidth > 0) {
      if (!isHls && autoRecoveryCountRef.current < 1) {
        autoRecoveryCountRef.current += 1;
        setCompatNotice('Buffering interrupted — reconnecting stream…');
        setIsBuffering(true);
        const resumeAt = video.currentTime;
        if (retryTimerRef.current) window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = window.setTimeout(() => {
          retryTimerRef.current = null;
          video.load();
          if (resumeAt > 0) video.currentTime = resumeAt;
          if (desiredPlayingRef.current) video.play().catch(() => undefined);
        }, 800);
        return;
      }
      setErrorMessage('Playback was interrupted. Click Retry Playback to continue.');
      return;
    }

    if (streamMode === 'transcode') {
      setErrorMessage(
        'Playback interrupted while transcoding. Ensure peers are active or retry playback.'
      );
    } else if (ffmpegAvailable) {
      if (!autoFallbackTriggeredRef.current) {
        autoFallbackTriggeredRef.current = true;
        setCompatNotice('Switching to H.264 compatibility stream...');
        onSwitchMode('transcode', currentTime);
        return;
      }
      setErrorMessage(
        'This video format or codec cannot play directly in the built-in player. Switch to compatibility mode to stream with FFmpeg.'
      );
    } else {
      setErrorMessage(
        'This video format or codec is not natively supported. Install FFmpeg or play an MP4/WebM torrent.'
      );
    }
  };

  const progressPercent = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const bufferedPercent = duration > 0 ? Math.min(100, (bufferedEnd / duration) * 100) : 0;
  const activeCues =
    activeSubtitleId && activeSubtitleCues.length > 0
      ? findActiveCues(activeSubtitleCues, cueClockTime + subtitleTimingOffsetSec)
      : [];
  const subtitleSizeClass =
    subtitleSize === 'small'
      ? 'text-[clamp(13px,1.5vw,18px)]'
      : subtitleSize === 'large'
        ? 'text-[clamp(20px,2.5vw,32px)]'
        : 'text-[clamp(15px,1.9vw,24px)]';
  const subtitleBgClass =
    subtitleBackground === 'solid'
      ? 'bg-black/95 px-3 py-1 rounded-md'
      : subtitleBackground === 'shadow'
        ? '[text-shadow:0_2px_5px_rgba(0,0,0,0.98),0_0_2px_rgba(0,0,0,0.98)]'
        : 'bg-black/70 px-3 py-1 rounded-md backdrop-blur-[2px]';

  return (
    <div
      ref={containerRef}
      onMouseMove={scheduleHideControls}
      onMouseLeave={() => {
        if (isPlaying && !menuOpenRef.current) setControlsVisible(false);
      }}
      className="relative w-full aspect-video bg-[#050608] rounded-xl overflow-hidden select-none group border border-zinc-800/80"
    >
      <video
        ref={videoRef}
        className="w-full h-full object-contain bg-black cursor-pointer"
        playsInline
        preload="auto"
        onClick={togglePlay}
        onDoubleClick={toggleFullscreen}
        onLoadedMetadata={handleLoadedMetadata}
        onLoadedData={(e) => checkForMissingVideoTrack(e.currentTarget)}
        onCanPlay={() => setIsBuffering(false)}
        onWaiting={() => {
          if (desiredPlayingRef.current) setIsBuffering(true);
        }}
        onPlaying={(e) => {
          if (!desiredPlayingRef.current) {
            e.currentTarget.pause();
            setIsPlaying(false);
            setIsBuffering(false);
            setControlsVisible(true);
            return;
          }
          setIsBuffering(false);
          setIsPlaying(true);
          scheduleHideControls();
          checkForMissingVideoTrack(e.currentTarget);
        }}
        onPause={() => {
          setIsPlaying(false);
          setIsBuffering(false);
          setControlsVisible(true);
          const video = videoRef.current;
          if (video) {
            const totalCurrent = isCompatMode ? seekOffsetRef.current + video.currentTime : video.currentTime;
            if (totalCurrent > 1) {
              lastSavedRef.current = Date.now();
              onProgressUpdate(totalCurrent, duration);
            }
          }
        }}
        onEnded={() => {
          desiredPlayingRef.current = false;
          setIsPlaying(false);
          setIsBuffering(false);
          setControlsVisible(true);
        }}
        onTimeUpdate={handleTimeUpdate}
        onProgress={() => {
          const video = videoRef.current;
          if (!video) return;
          if (video.buffered.length > 0) {
            const bufEnd = video.buffered.end(video.buffered.length - 1);
            setBufferedEnd(Math.max(seekOffsetSec + bufEnd, seekOffsetSec + hlsPlaylistEndRef.current));
          }
        }}
        onError={handleError}
      />

      {/* Safe plain-text subtitle caption overlay (moves smoothly above controls when visible) */}
      {activeCues.length > 0 && !errorMessage && (
        <div
          className={`pointer-events-none absolute inset-x-4 sm:inset-x-8 bottom-0 flex flex-col items-center gap-1.5 text-center z-10 transition-transform duration-200 ${
            controlsVisible || !isPlaying ? '-translate-y-20 sm:-translate-y-24' : '-translate-y-5 sm:-translate-y-7'
          }`}
          aria-live="off"
        >
          {activeCues.map((cue, idx) => (
            <div
              key={`${cue.startSec}-${idx}`}
              className={`max-w-[88%] text-white font-medium leading-snug tracking-[0.01em] ${subtitleSizeClass} ${subtitleBgClass}`}
            >
              {cue.text.split('\n').map((line, lineIdx) => (
                <span key={lineIdx} className="block">
                  {line}
                </span>
              ))}
            </div>
          ))}
        </div>
      )}

      {/* Buffering overlay */}
      {isBuffering && !errorMessage && (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center bg-black/45">
          <Loader2 className="w-9 h-9 text-amber-400 animate-spin" />
          <p className="mt-3 text-sm font-medium text-zinc-100">
            {isCompatMode ? 'Preparing synchronized HLS stream...' : 'Buffering video segments...'}
          </p>
        </div>
      )}

      {/* Brief notice toast */}
      {compatNotice && !errorMessage && (
        <div className="pointer-events-none absolute top-14 left-4 z-20 px-3.5 py-2 rounded-lg bg-zinc-950/90 border border-amber-500/40 text-xs text-amber-200 backdrop-blur-md">
          {compatNotice}
        </div>
      )}

      {/* Playback error overlay */}
      {errorMessage && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/90 px-6 text-center z-20">
          <AlertCircle className="w-10 h-10 text-amber-400 mb-3" />
          <h4 className="text-base font-semibold text-zinc-100">Playback Interrupted</h4>
          <p className="mt-1.5 max-w-md text-sm text-zinc-400 leading-relaxed">{errorMessage}</p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
            {streamMode !== 'transcode' && ffmpegAvailable && (
              <button
                onClick={() => onSwitchMode('transcode', currentTime)}
                className="px-4 py-2 text-sm font-medium rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 transition-colors cursor-pointer whitespace-nowrap"
              >
                Enable H.264 Transcode
              </button>
            )}
            <button
              onClick={() => {
                setErrorMessage(null);
                setIsBuffering(true);
                networkErrorCountRef.current = 0;
                mediaErrorCountRef.current = 0;
                autoRecoveryCountRef.current = 0;
                desiredPlayingRef.current = true;
                if (isHls && onRetryStream) {
                  onRetryStream(currentTime);
                  return;
                }
                if (hlsRef.current) {
                  hlsRef.current.startLoad();
                } else {
                  videoRef.current?.load();
                }
                videoRef.current?.play().catch(() => undefined);
              }}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-100 transition-colors cursor-pointer whitespace-nowrap"
            >
              <RefreshCw className="w-4 h-4" />
              Retry Playback
            </button>
            {isCompatMode && (
              <button
                onClick={() => onSwitchMode('direct', 0)}
                className="px-4 py-2 text-sm font-medium rounded-lg text-zinc-300 hover:text-white border border-zinc-700 hover:border-zinc-500 transition-colors cursor-pointer whitespace-nowrap"
              >
                Try Direct Stream
              </button>
            )}
          </div>
        </div>
      )}

      {/* Resume prompt */}
      {showResumeBanner && !errorMessage && (
        <div className="absolute top-4 left-4 right-4 sm:right-auto z-20 flex items-center gap-4 px-4 py-3 rounded-lg bg-zinc-950/90 border border-zinc-700/80 backdrop-blur-md">
          <p className="text-sm text-zinc-200">
            Resume from <span className="font-mono tabular-nums text-amber-400">{formatDuration(resumePosition)}</span>?
          </p>
          <div className="flex items-center gap-2">
            <button
              onClick={() => {
                seekToTime(resumePosition);
                setShowResumeBanner(false);
              }}
              className="px-3 py-1 text-xs font-medium rounded-md bg-amber-500 hover:bg-amber-400 text-zinc-950 transition-colors cursor-pointer"
            >
              Resume
            </button>
            <button
              onClick={() => setShowResumeBanner(false)}
              className="px-2.5 py-1 text-xs font-medium text-zinc-400 hover:text-zinc-100 transition-colors cursor-pointer"
            >
              Start over
            </button>
          </div>
        </div>
      )}

      {/* Top subtle scrim with title */}
      <div
        className={`pointer-events-none absolute top-0 inset-x-0 px-5 pt-4 pb-10 bg-gradient-to-b from-black/75 to-transparent transition-opacity duration-200 ${
          controlsVisible || !isPlaying ? 'opacity-100' : 'opacity-0'
        }`}
      >
        <div className="flex items-center justify-between gap-4">
          <p className="text-sm font-medium text-zinc-100 truncate">{title}</p>
          {streamMode === 'transcode' && (
            <span className="text-xs font-medium text-amber-300 whitespace-nowrap shrink-0">
              HLS Transcode
            </span>
          )}
          {streamMode === 'remux' && (
            <span className="text-xs font-medium text-amber-300 whitespace-nowrap shrink-0">
              HLS Remux
            </span>
          )}
        </div>
      </div>

      {/* Bottom control bar */}
      <div
        className={`absolute bottom-0 inset-x-0 z-30 px-4 sm:px-5 pt-12 pb-3.5 bg-gradient-to-t from-black/90 via-black/55 to-transparent transition-opacity duration-200 ${
          controlsVisible || !isPlaying ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      >
        {/* Interactive timeline + piece availability strip */}
        <div
          className="relative h-5 flex items-center cursor-pointer group/seek"
          onClick={(e) => {
            e.stopPropagation();
            if (!duration) return;
            const rect = e.currentTarget.getBoundingClientRect();
            const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
            seekToTime(ratio * duration);
          }}
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            setHoverPercent(Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)));
          }}
          onMouseLeave={() => setHoverPercent(null)}
        >
          {hoverPercent !== null && duration > 0 && (
            <div
              className="pointer-events-none absolute -top-7 px-2 py-0.5 rounded bg-zinc-900 border border-zinc-700 text-[11px] font-mono tabular-nums text-zinc-100 -translate-x-1/2"
              style={{ left: `${hoverPercent * 100}%` }}
            >
              {formatDuration(hoverPercent * duration)}
            </div>
          )}

          <div className="relative w-full h-1.5 group-hover/seek:h-2 transition-all rounded-full overflow-hidden bg-zinc-700/60">
            {pieceMap.length > 0 && (
              <div className="absolute inset-0 flex">
                {pieceMap.map((bucket, idx) => (
                  <div
                    key={idx}
                    className="h-full flex-1"
                    style={{
                      backgroundColor:
                        bucket.ratio >= 0.99
                          ? 'rgba(229, 158, 60, 0.38)'
                          : bucket.ratio > 0
                            ? 'rgba(229, 158, 60, 0.18)'
                            : bucket.priority
                              ? 'rgba(255, 255, 255, 0.12)'
                              : 'transparent',
                    }}
                  />
                ))}
              </div>
            )}

            <div
              className="absolute inset-y-0 left-0 bg-zinc-300/35"
              style={{ width: `${bufferedPercent}%` }}
            />

            <div
              className="absolute inset-y-0 left-0 bg-amber-400"
              style={{ width: `${progressPercent}%` }}
            />
          </div>

          <div
            className="pointer-events-none absolute w-3 h-3 rounded-full bg-amber-400 shadow -translate-x-1/2 scale-0 group-hover/seek:scale-100 transition-transform"
            style={{ left: `${progressPercent}%` }}
          />
        </div>

        {/* Transport buttons */}
        <div className="mt-2 flex items-center justify-between gap-3">
          <div className="flex items-center gap-1.5 sm:gap-2.5">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                togglePlay();
              }}
              className="p-2 rounded-lg text-zinc-100 hover:bg-white/10 transition-colors cursor-pointer"
              aria-label={isPlaying ? 'Pause' : 'Play'}
            >
              {isPlaying ? <Pause className="w-5 h-5" /> : <Play className="w-5 h-5 fill-current" />}
            </button>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                seekToTime(currentTime - 10);
              }}
              className="hidden sm:flex p-1.5 rounded-lg text-zinc-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
              aria-label="Back 10 seconds"
            >
              <RotateCcw className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                seekToTime(currentTime + 10);
              }}
              className="hidden sm:flex p-1.5 rounded-lg text-zinc-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
              aria-label="Forward 10 seconds"
            >
              <RotateCw className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-1.5 group/vol">
              <button
                type="button"
                onClick={toggleMute}
                className="p-1.5 rounded-lg text-zinc-200 hover:bg-white/10 transition-colors cursor-pointer"
                aria-label={isMuted ? 'Unmute' : 'Mute'}
              >
                {isMuted || volume === 0 ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={isMuted ? 0 : volume}
                onChange={(e) => changeVolume(Number.parseFloat(e.target.value))}
                className="streamio-range hidden sm:block w-16 md:w-20"
                aria-label="Volume"
              />
            </div>

            <div className="ml-1 text-xs font-mono tabular-nums text-zinc-200 whitespace-nowrap">
              <span>{formatDuration(currentTime)}</span>
              <span className="text-zinc-500 mx-1">/</span>
              <span className="text-zinc-400">{duration > 0 ? formatDuration(duration) : '—'}</span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 relative">
            {onSelectSubtitle && (
              <div ref={subtitleMenuWrapRef} className="relative">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setShowSpeedMenu(false);
                    setShowSubtitleMenu((prev) => !prev);
                    scheduleHideControls();
                  }}
                  className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                    activeSubtitleId
                      ? 'text-amber-400 bg-amber-500/15 hover:bg-amber-500/25'
                      : 'text-zinc-200 hover:bg-white/10'
                  }`}
                  aria-label="Subtitles (CC)"
                  aria-expanded={showSubtitleMenu}
                >
                  <Subtitles className="w-4 h-4" />
                </button>
                {showSubtitleMenu && (
                  <SubtitleMenu
                    tracks={subtitleTracks}
                    activeTrackId={activeSubtitleId}
                    loading={subtitleLoading}
                    error={subtitleError}
                    statusNote={subtitleStatusNote}
                    isVideoComplete={isVideoComplete}
                    videoProgressPercent={videoProgressPercent}
                    size={subtitleSize}
                    background={subtitleBackground}
                    timingOffsetSec={subtitleTimingOffsetSec}
                    onSelectTrack={(id) => onSelectSubtitle(id)}
                    onUploadFile={(file) => onUploadSubtitleFile?.(file)}
                    onChangeSize={(nextSize) => onChangeSubtitleSize?.(nextSize)}
                    onChangeBackground={(nextBg) => onChangeSubtitleBackground?.(nextBg)}
                    onChangeTimingOffset={(offset) => onChangeSubtitleTimingOffset?.(offset)}
                  />
                )}
              </div>
            )}

            <div className="relative">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setShowSubtitleMenu(false);
                  setShowSpeedMenu((prev) => !prev);
                  scheduleHideControls();
                }}
                className="px-2.5 py-1 rounded-md text-xs font-mono tabular-nums text-zinc-200 hover:bg-white/10 transition-colors cursor-pointer whitespace-nowrap"
                aria-label="Playback speed"
              >
                {playbackRate}x
              </button>
              {showSpeedMenu && (
                <div className="absolute bottom-full right-0 mb-2 py-1 min-w-[76px] rounded-lg bg-zinc-950/95 border border-zinc-700/80 shadow-xl z-30">
                  {PLAYBACK_SPEEDS.map((speed) => (
                    <button
                      key={speed}
                      type="button"
                      onClick={() => changeSpeed(speed)}
                      className={`w-full px-3 py-1.5 text-left text-xs font-mono tabular-nums transition-colors cursor-pointer ${
                        speed === playbackRate
                          ? 'text-amber-400 bg-amber-500/10'
                          : 'text-zinc-300 hover:bg-white/10'
                      }`}
                    >
                      {speed}x
                    </button>
                  ))}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={toggleFullscreen}
              className="p-1.5 rounded-lg text-zinc-200 hover:bg-white/10 transition-colors cursor-pointer"
              aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
            >
              {isFullscreen ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
