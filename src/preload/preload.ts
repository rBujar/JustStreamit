import { contextBridge, ipcRenderer } from 'electron';
import type { AddTorrentRequest, AppSettings, AppSnapshot, UpdateProgressRequest } from '../shared/types.js';

contextBridge.exposeInMainWorld('streamio', {
  isElectron: true,
  getSnapshot: () => ipcRenderer.invoke('streamio:getSnapshot'),
  addMagnet: (req: AddTorrentRequest) => ipcRenderer.invoke('streamio:addMagnet', req),
  importTorrentFile: (payload: { name: string; buffer: ArrayBuffer }, saveMode?: 'cache' | 'download') =>
    ipcRenderer.invoke('streamio:importTorrentBuffer', { buffer: payload.buffer, saveMode }),
  pickTorrentFileDialog: () => ipcRenderer.invoke('streamio:pickTorrentFile'),
  pickDownloadFolderDialog: () => ipcRenderer.invoke('streamio:pickDownloadFolder'),
  selectFile: (infoHash: string, fileIndex: number) =>
    ipcRenderer.invoke('streamio:selectFile', infoHash, fileIndex),
  pauseTorrent: (infoHash: string) => ipcRenderer.invoke('streamio:pauseTorrent', infoHash),
  resumeTorrent: (infoHash: string) => ipcRenderer.invoke('streamio:resumeTorrent', infoHash),
  removeTorrent: (infoHash: string, deleteData: boolean) =>
    ipcRenderer.invoke('streamio:removeTorrent', infoHash, deleteData),
  notifySeek: (infoHash: string, fileIndex: number, byteOffset: number) =>
    ipcRenderer.invoke('streamio:notifySeek', infoHash, fileIndex, byteOffset),
  probeMedia: (infoHash: string, fileIndex: number) =>
    ipcRenderer.invoke('streamio:probeMedia', infoHash, fileIndex),
  getStreamUrl: (
    infoHash: string,
    fileIndex: number,
    mode?: 'direct' | 'remux' | 'transcode',
    startTimeSec?: number,
    audioIndex?: number
  ) => ipcRenderer.invoke('streamio:getStreamUrl', infoHash, fileIndex, mode, startTimeSec, audioIndex),
  startHlsSession: (
    infoHash: string,
    fileIndex: number,
    mode: 'remux' | 'transcode',
    startTimeSec?: number,
    audioIndex?: number
  ) => ipcRenderer.invoke('streamio:startHlsSession', infoHash, fileIndex, mode, startTimeSec, audioIndex),
  stopHlsSession: (sessionId: string) => ipcRenderer.invoke('streamio:stopHlsSession', sessionId),
  getTorrentSubtitle: (infoHash: string, fileIndex: number) =>
    ipcRenderer.invoke('streamio:getTorrentSubtitle', infoHash, fileIndex),
  getEmbeddedSubtitle: (infoHash: string, fileIndex: number, subtitleIndex: number) =>
    ipcRenderer.invoke('streamio:getEmbeddedSubtitle', infoHash, fileIndex, subtitleIndex),
  getLiveEmbeddedSubtitle: (infoHash: string, fileIndex: number, subtitleIndex: number) =>
    ipcRenderer.invoke('streamio:getLiveEmbeddedSubtitle', infoHash, fileIndex, subtitleIndex),
  stopLiveEmbeddedSubtitle: (infoHash: string, fileIndex: number, subtitleIndex?: number) =>
    ipcRenderer.invoke('streamio:stopLiveEmbeddedSubtitle', infoHash, fileIndex, subtitleIndex),
  updateLibraryProgress: (req: UpdateProgressRequest) =>
    ipcRenderer.invoke('streamio:updateLibraryProgress', req),
  removeLibraryEntry: (infoHash: string, fileIndex?: number) =>
    ipcRenderer.invoke('streamio:removeLibraryEntry', infoHash, fileIndex),
  updateSettings: (partial: Partial<AppSettings>) =>
    ipcRenderer.invoke('streamio:updateSettings', partial),
  clearCache: () => ipcRenderer.invoke('streamio:clearCache'),
  subscribe: (onSnapshot: (snapshot: AppSnapshot) => void) => {
    const handler = (_event: unknown, snapshot: AppSnapshot) => onSnapshot(snapshot);
    ipcRenderer.on('streamio:snapshot', handler);
    return () => {
      ipcRenderer.removeListener('streamio:snapshot', handler);
    };
  },
});
