export type NavSection = 'home' | 'streaming' | 'library' | 'downloads' | 'settings';

export type TorrentStatus =
  | 'connecting'
  | 'fetching_metadata'
  | 'buffering'
  | 'ready'
  | 'streaming'
  | 'downloading'
  | 'paused'
  | 'seeding'
  | 'no_peers'
  | 'error';

export type PlaybackCompatibility = 'native' | 'remux' | 'transcode' | 'unsupported';

export interface TorrentFileInfo {
  index: number;
  name: string;
  path: string;
  length: number;
  downloaded: number;
  progress: number;
  isVideo: boolean;
  isSubtitle: boolean;
  extension: string;
  mimeType: string;
  compatibility: PlaybackCompatibility;
}

export interface PieceAvailabilityBucket {
  /** 0..1 fraction of pieces in this bucket that are verified/downloaded */
  ratio: number;
  /** True when this bucket is actively prioritized for sequential playback */
  priority: boolean;
}

export interface TorrentSummary {
  infoHash: string;
  name: string;
  magnetURI: string;
  status: TorrentStatus;
  statusMessage: string;
  errorMessage: string | null;
  totalSize: number;
  downloaded: number;
  uploaded: number;
  progress: number;
  downloadSpeed: number;
  uploadSpeed: number;
  numPeers: number;
  numSeeders: number;
  timeRemaining: number | null;
  ratio: number;
  addedAt: number;
  paused: boolean;
  metadataReady: boolean;
  isTemporaryCache: boolean;
  savePath: string;
  selectedFileIndex: number | null;
  bufferedBytes: number;
  bufferTargetBytes: number;
  bufferPercent: number;
  readyToPlay: boolean;
  pieceCount: number;
  pieceLength: number;
  pieceMap: PieceAvailabilityBucket[];
  files: TorrentFileInfo[];
  videoFiles: TorrentFileInfo[];
}

export type StreamMode = 'direct' | 'remux' | 'transcode';

export interface AudioTrackInfo {
  index: number;
  language: string | null;
  title: string | null;
  codec: string | null;
  channels: number | null;
  isDefault: boolean;
}

export interface HlsSessionInfo {
  sessionId: string;
  playlistUrl: string;
  mode: 'remux' | 'transcode';
  startTimeSec: number;
  audioStreamIndex: number;
  canSeekArbitrary: boolean;
}

export type SubtitleSize = 'small' | 'medium' | 'large';
export type SubtitleBackground = 'translucent' | 'solid' | 'shadow';

export interface EmbeddedSubtitleTrackInfo {
  index: number;
  language: string | null;
  title: string | null;
  codec: string | null;
  isDefault: boolean;
  isForced: boolean;
  isImageBased: boolean;
}

export interface SubtitleTrackOption {
  id: string;
  source: 'torrent' | 'embedded' | 'upload';
  label: string;
  language: string | null;
  format: string | null;
  isDefault: boolean;
  supported: boolean;
  unsupportedReason?: string;
  fileIndex?: number;
  streamIndex?: number;
  cuesText?: string;
}

export interface MediaProbeInfo {
  container: string | null;
  videoCodec: string | null;
  audioCodec: string | null;
  pixelFormat: string | null;
  videoProfile: string | null;
  duration: number | null;
  width: number | null;
  height: number | null;
  bitrate: number | null;
  needsTranscode: boolean;
  canDirectPlay: boolean;
  canRemuxVideo: boolean;
  recommendedMode: StreamMode;
  reason: string | null;
  ffmpegAvailable: boolean;
  audioStreamIndex?: number;
  audioChannels?: number | null;
  audioSampleRate?: number | null;
  audioLanguage?: string | null;
  audioTracks?: AudioTrackInfo[];
  subtitleTracks?: EmbeddedSubtitleTrackInfo[];
}

export interface LibraryEntry {
  infoHash: string;
  name: string;
  fileName: string;
  fileIndex: number;
  fileSize: number;
  magnetURI: string;
  addedAt: number;
  lastPlayedAt: number | null;
  playbackPosition: number;
  duration: number;
  extension: string;
  isTemporaryCache: boolean;
}

export interface AppSettings {
  downloadPath: string;
  cacheLimitMB: number;
  maxDownloadSpeedKBps: number;
  maxUploadSpeedKBps: number;
  maxConnections: number;
  bufferThresholdMB: number;
  autoPlayWhenReady: boolean;
  autoResumePlayback: boolean;
  keepFilesAfterStream: boolean;
  enableTranscoding: boolean;
  subtitleSize: SubtitleSize;
  subtitleBackground: SubtitleBackground;
  theme: 'dark' | 'light';
}

export interface StorageStats {
  downloadPath: string;
  cacheUsedBytes: number;
  cacheLimitBytes: number;
  diskFreeBytes: number | null;
  diskTotalBytes: number | null;
  ffmpegAvailable: boolean;
  ffprobeAvailable: boolean;
  ffmpegVersion: string | null;
  runtime: 'electron' | 'web-server';
  platform: string;
  activeStreamCount: number;
}

export interface AppSnapshot {
  torrents: TorrentSummary[];
  library: LibraryEntry[];
  settings: AppSettings;
  storage: StorageStats;
  timestamp: number;
}

export interface AddTorrentRequest {
  magnetURI: string;
  saveMode?: 'cache' | 'download';
  autoSelectVideo?: boolean;
}

export interface UpdateProgressRequest {
  infoHash: string;
  fileIndex: number;
  fileName: string;
  playbackPosition: number;
  duration: number;
}

export interface StreamErrorPayload {
  code: string;
  message: string;
  detail?: string;
}

export interface LiveEmbeddedSubtitleResult {
  vtt: string;
  status: 'extracting' | 'complete' | 'error';
  cueCount: number;
  error?: string;
}

export interface StreamioBridgeAPI {
  isElectron: boolean;
  getSnapshot: () => Promise<AppSnapshot>;
  addMagnet: (req: AddTorrentRequest) => Promise<TorrentSummary>;
  importTorrentFile: (file: File | { name: string; buffer: ArrayBuffer }, saveMode?: 'cache' | 'download') => Promise<TorrentSummary>;
  pickTorrentFileDialog?: () => Promise<{ canceled: boolean; torrent?: TorrentSummary }>;
  pickDownloadFolderDialog?: () => Promise<{ canceled: boolean; path?: string }>;
  selectFile: (infoHash: string, fileIndex: number) => Promise<TorrentSummary>;
  pauseTorrent: (infoHash: string) => Promise<TorrentSummary>;
  resumeTorrent: (infoHash: string) => Promise<TorrentSummary>;
  removeTorrent: (infoHash: string, deleteData: boolean) => Promise<void>;
  notifySeek: (infoHash: string, fileIndex: number, byteOffset: number) => Promise<void>;
  probeMedia: (infoHash: string, fileIndex: number) => Promise<MediaProbeInfo>;
  getStreamUrl: (
    infoHash: string,
    fileIndex: number,
    mode?: StreamMode,
    startTimeSec?: number,
    audioIndex?: number
  ) => Promise<string>;
  startHlsSession: (
    infoHash: string,
    fileIndex: number,
    mode: 'remux' | 'transcode',
    startTimeSec?: number,
    audioIndex?: number
  ) => Promise<HlsSessionInfo>;
  stopHlsSession: (sessionId: string) => Promise<void>;
  getTorrentSubtitle: (infoHash: string, fileIndex: number) => Promise<string>;
  getEmbeddedSubtitle: (infoHash: string, fileIndex: number, subtitleIndex: number) => Promise<string>;
  getLiveEmbeddedSubtitle: (
    infoHash: string,
    fileIndex: number,
    subtitleIndex: number
  ) => Promise<LiveEmbeddedSubtitleResult>;
  stopLiveEmbeddedSubtitle: (infoHash: string, fileIndex: number, subtitleIndex?: number) => Promise<void>;
  updateLibraryProgress: (req: UpdateProgressRequest) => Promise<LibraryEntry>;
  removeLibraryEntry: (infoHash: string, fileIndex: number) => Promise<void>;
  updateSettings: (partial: Partial<AppSettings>) => Promise<AppSettings>;
  clearCache: () => Promise<{ clearedBytes: number; storage: StorageStats }>;
  subscribe: (onSnapshot: (snapshot: AppSnapshot) => void) => () => void;
}
