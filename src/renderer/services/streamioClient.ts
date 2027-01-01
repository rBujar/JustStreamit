import type {
  AddTorrentRequest,
  AppSettings,
  AppSnapshot,
  LibraryEntry,
  MediaProbeInfo,
  StorageStats,
  StreamioBridgeAPI,
  StreamMode,
  TorrentSummary,
  UpdateProgressRequest,
} from '../../shared/types.js';

declare global {
  interface Window {
    streamio?: StreamioBridgeAPI;
  }
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const contentType = res.headers.get('content-type') ?? '';
  const data = contentType.includes('application/json') ? await res.json() : null;
  if (!res.ok) {
    const errMsg =
      (data && typeof data.error === 'string' && data.error) ||
      `Request failed (${res.status}).`;
    throw new Error(errMsg);
  }
  return data as T;
}

function createWebClient(): StreamioBridgeAPI {
  return {
    isElectron: false,

    getSnapshot: () => fetchJson<AppSnapshot>('/api/snapshot'),

    addMagnet: (req: AddTorrentRequest) =>
      fetchJson<TorrentSummary>('/api/torrents/magnet', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(req),
      }),

    importTorrentFile: async (file: File | { name: string; buffer: ArrayBuffer }, saveMode?: 'cache' | 'download') => {
      const formData = new FormData();
      if (file instanceof File) {
        formData.append('torrent', file);
      } else {
        formData.append('torrent', new Blob([file.buffer]), file.name);
      }
      if (saveMode) formData.append('saveMode', saveMode);
      return fetchJson<TorrentSummary>('/api/torrents/file', {
        method: 'POST',
        body: formData,
      });
    },

    selectFile: (infoHash: string, fileIndex: number) =>
      fetchJson<TorrentSummary>(`/api/torrents/${encodeURIComponent(infoHash)}/select-file`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileIndex }),
      }),

    pauseTorrent: (infoHash: string) =>
      fetchJson<TorrentSummary>(`/api/torrents/${encodeURIComponent(infoHash)}/pause`, {
        method: 'POST',
      }),

    resumeTorrent: (infoHash: string) =>
      fetchJson<TorrentSummary>(`/api/torrents/${encodeURIComponent(infoHash)}/resume`, {
        method: 'POST',
      }),

    removeTorrent: async (infoHash: string, deleteData: boolean) => {
      await fetchJson<{ ok: boolean }>(
        `/api/torrents/${encodeURIComponent(infoHash)}?deleteData=${deleteData ? 'true' : 'false'}`,
        { method: 'DELETE' }
      );
    },

    notifySeek: async (infoHash: string, fileIndex: number, byteOffset: number) => {
      await fetch(`/api/torrents/${encodeURIComponent(infoHash)}/seek`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileIndex, byteOffset }),
      }).catch(() => undefined);
    },

    probeMedia: (infoHash: string, fileIndex: number) =>
      fetchJson<MediaProbeInfo>(`/api/stream/${encodeURIComponent(infoHash)}/${fileIndex}/probe`),

    getStreamUrl: async (
      infoHash: string,
      fileIndex: number,
      mode?: StreamMode,
      startTimeSec?: number,
      audioIndex?: number
    ) => {
      const params = new URLSearchParams();
      if (mode === 'remux' || mode === 'transcode') params.set('mode', mode);
      if (typeof startTimeSec === 'number' && Number.isFinite(startTimeSec) && startTimeSec > 0) {
        params.set('t', String(Math.floor(startTimeSec)));
      }
      if (typeof audioIndex === 'number' && Number.isInteger(audioIndex) && audioIndex >= 0) {
        params.set('audio', String(audioIndex));
      }
      const qs = params.toString();
      return `/api/stream/${encodeURIComponent(infoHash)}/${fileIndex}${qs ? `?${qs}` : ''}`;
    },

    startHlsSession: (
      infoHash: string,
      fileIndex: number,
      mode: 'remux' | 'transcode',
      startTimeSec?: number,
      audioIndex?: number
    ) =>
      fetchJson('/api/hls/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ infoHash, fileIndex, mode, startTimeSec, audioIndex }),
      }),

    stopHlsSession: async (sessionId: string) => {
      await fetch(`/api/hls/${encodeURIComponent(sessionId)}`, { method: 'DELETE' }).catch(() => undefined);
    },

    getTorrentSubtitle: async (infoHash: string, fileIndex: number) => {
      const res = await fetch(`/api/subtitles/${encodeURIComponent(infoHash)}/torrent/${fileIndex}`);
      if (!res.ok) {
        const contentType = res.headers.get('content-type') ?? '';
        const errData = contentType.includes('application/json') ? await res.json().catch(() => null) : null;
        throw new Error(errData?.error || 'Unable to load subtitle file.');
      }
      return res.text();
    },

    getEmbeddedSubtitle: async (infoHash: string, fileIndex: number, subtitleIndex: number) => {
      const res = await fetch(
        `/api/subtitles/${encodeURIComponent(infoHash)}/${fileIndex}/embedded/${subtitleIndex}`
      );
      if (!res.ok) {
        const contentType = res.headers.get('content-type') ?? '';
        const errData = contentType.includes('application/json') ? await res.json().catch(() => null) : null;
        throw new Error(errData?.error || 'Unable to extract embedded subtitle.');
      }
      return res.text();
    },

    getLiveEmbeddedSubtitle: (infoHash: string, fileIndex: number, subtitleIndex: number) =>
      fetchJson(
        `/api/subtitles/${encodeURIComponent(infoHash)}/${fileIndex}/embedded/${subtitleIndex}/live`
      ),

    stopLiveEmbeddedSubtitle: async (infoHash: string, fileIndex: number, subtitleIndex?: number) => {
      const qs = subtitleIndex !== undefined ? `?subtitleIndex=${subtitleIndex}` : '';
      await fetch(`/api/subtitles/${encodeURIComponent(infoHash)}/${fileIndex}/embedded${qs}`, {
        method: 'DELETE',
      }).catch(() => undefined);
    },

    updateLibraryProgress: (req: UpdateProgressRequest) =>
      fetchJson<LibraryEntry>('/api/library/progress', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(req),
      }),

    removeLibraryEntry: async (infoHash: string, fileIndex?: number) => {
      const query = fileIndex !== undefined ? `?fileIndex=${fileIndex}` : '';
      await fetchJson<{ ok: boolean }>(`/api/library/${encodeURIComponent(infoHash)}${query}`, {
        method: 'DELETE',
      });
    },

    updateSettings: (partial: Partial<AppSettings>) =>
      fetchJson<AppSettings>('/api/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(partial),
      }),

    clearCache: () =>
      fetchJson<{ clearedBytes: number; storage: StorageStats }>('/api/storage/clear-cache', {
        method: 'POST',
      }),

    subscribe: (onSnapshot: (snapshot: AppSnapshot) => void) => {
      const es = new EventSource('/api/events');
      es.onmessage = (event) => {
        try {
          const parsed = JSON.parse(event.data) as AppSnapshot;
          onSnapshot(parsed);
        } catch {
          // Ignore malformed keepalive frames
        }
      };
      return () => {
        es.close();
      };
    },
  };
}

export const streamioClient: StreamioBridgeAPI =
  typeof window !== 'undefined' && window.streamio ? window.streamio : createWebClient();
