// src/preload/preload.ts
var import_electron = require("electron");
import_electron.contextBridge.exposeInMainWorld("streamio", {
  isElectron: true,
  getSnapshot: () => import_electron.ipcRenderer.invoke("streamio:getSnapshot"),
  addMagnet: (req) => import_electron.ipcRenderer.invoke("streamio:addMagnet", req),
  importTorrentFile: (payload, saveMode) => import_electron.ipcRenderer.invoke("streamio:importTorrentBuffer", { buffer: payload.buffer, saveMode }),
  pickTorrentFileDialog: () => import_electron.ipcRenderer.invoke("streamio:pickTorrentFile"),
  pickDownloadFolderDialog: () => import_electron.ipcRenderer.invoke("streamio:pickDownloadFolder"),
  selectFile: (infoHash, fileIndex) => import_electron.ipcRenderer.invoke("streamio:selectFile", infoHash, fileIndex),
  pauseTorrent: (infoHash) => import_electron.ipcRenderer.invoke("streamio:pauseTorrent", infoHash),
  resumeTorrent: (infoHash) => import_electron.ipcRenderer.invoke("streamio:resumeTorrent", infoHash),
  removeTorrent: (infoHash, deleteData) => import_electron.ipcRenderer.invoke("streamio:removeTorrent", infoHash, deleteData),
  notifySeek: (infoHash, fileIndex, byteOffset) => import_electron.ipcRenderer.invoke("streamio:notifySeek", infoHash, fileIndex, byteOffset),
  probeMedia: (infoHash, fileIndex) => import_electron.ipcRenderer.invoke("streamio:probeMedia", infoHash, fileIndex),
  getStreamUrl: (infoHash, fileIndex, mode, startTimeSec, audioIndex) => import_electron.ipcRenderer.invoke("streamio:getStreamUrl", infoHash, fileIndex, mode, startTimeSec, audioIndex),
  startHlsSession: (infoHash, fileIndex, mode, startTimeSec, audioIndex) => import_electron.ipcRenderer.invoke("streamio:startHlsSession", infoHash, fileIndex, mode, startTimeSec, audioIndex),
  stopHlsSession: (sessionId) => import_electron.ipcRenderer.invoke("streamio:stopHlsSession", sessionId),
  getTorrentSubtitle: (infoHash, fileIndex) => import_electron.ipcRenderer.invoke("streamio:getTorrentSubtitle", infoHash, fileIndex),
  getEmbeddedSubtitle: (infoHash, fileIndex, subtitleIndex) => import_electron.ipcRenderer.invoke("streamio:getEmbeddedSubtitle", infoHash, fileIndex, subtitleIndex),
  getLiveEmbeddedSubtitle: (infoHash, fileIndex, subtitleIndex) => import_electron.ipcRenderer.invoke("streamio:getLiveEmbeddedSubtitle", infoHash, fileIndex, subtitleIndex),
  stopLiveEmbeddedSubtitle: (infoHash, fileIndex, subtitleIndex) => import_electron.ipcRenderer.invoke("streamio:stopLiveEmbeddedSubtitle", infoHash, fileIndex, subtitleIndex),
  updateLibraryProgress: (req) => import_electron.ipcRenderer.invoke("streamio:updateLibraryProgress", req),
  removeLibraryEntry: (infoHash, fileIndex) => import_electron.ipcRenderer.invoke("streamio:removeLibraryEntry", infoHash, fileIndex),
  updateSettings: (partial) => import_electron.ipcRenderer.invoke("streamio:updateSettings", partial),
  clearCache: () => import_electron.ipcRenderer.invoke("streamio:clearCache"),
  subscribe: (onSnapshot) => {
    const handler = (_event, snapshot) => onSnapshot(snapshot);
    import_electron.ipcRenderer.on("streamio:snapshot", handler);
    return () => {
      import_electron.ipcRenderer.removeListener("streamio:snapshot", handler);
    };
  }
});
