declare module 'webtorrent' {
  import type { EventEmitter } from 'events';
  import type { Readable } from 'stream';

  export interface TorrentPieceBitfield {
    get(index: number): boolean;
    buffer: Buffer;
  }

  export interface WebTorrentWire {
    peerChoking: boolean;
    peerInterested: boolean;
    amChoking: boolean;
    amInterested: boolean;
    downloaded: number;
    uploaded: number;
    peerExtendedMapping?: Record<string, number>;
    peerPieces?: TorrentPieceBitfield;
    remoteAddress?: string;
    remotePort?: number;
    type?: string;
  }

  export interface WebTorrentFile {
    name: string;
    path: string;
    length: number;
    downloaded: number;
    progress: number;
    select(): void;
    deselect(): void;
    createReadStream(opts?: { start?: number; end?: number }): Readable;
    getStreamURL?(cb: (err: Error | null, url?: string) => void): void;
  }

  export interface WebTorrentInstance extends EventEmitter {
    infoHash: string;
    magnetURI: string;
    name: string;
    path: string;
    length: number;
    pieceLength: number;
    pieces: Array<{ length: number; missing: number }>;
    bitfield?: TorrentPieceBitfield;
    files: WebTorrentFile[];
    wires: WebTorrentWire[];
    downloaded: number;
    uploaded: number;
    downloadSpeed: number;
    uploadSpeed: number;
    progress: number;
    ratio: number;
    timeRemaining: number;
    numPeers: number;
    paused: boolean;
    ready: boolean;
    done: boolean;
    destroyed: boolean;
    metadata?: Buffer;
    pause(): void;
    resume(): void;
    select(start: number, end: number, priority?: number | boolean, notify?: () => void): void;
    deselect(start: number, end: number, priority?: number | boolean): void;
    critical(start: number, end: number): void;
    destroy(opts?: { destroyStore?: boolean }, cb?: (err?: Error | null) => void): void;
  }

  export interface WebTorrentClientOptions {
    maxConns?: number;
    nodeId?: string | Buffer;
    peerId?: string | Buffer;
    tracker?: boolean | Record<string, unknown>;
    dht?: boolean | Record<string, unknown>;
    webSeeds?: boolean;
    utp?: boolean;
    downloadLimit?: number;
    uploadLimit?: number;
    lsd?: boolean;
  }

  export interface AddTorrentOptions {
    path?: string;
    announce?: string[];
    maxWebConns?: number;
    skipVerify?: boolean;
    store?: unknown;
    destroyStoreOnDestroy?: boolean;
  }

  export default class WebTorrent extends EventEmitter {
    peerId: string;
    torrents: WebTorrentInstance[];
    downloadSpeed: number;
    uploadSpeed: number;
    progress: number;
    ratio: number;
    constructor(opts?: WebTorrentClientOptions);
    add(
      torrentId: string | Buffer | Record<string, unknown>,
      opts?: AddTorrentOptions,
      ontorrent?: (torrent: WebTorrentInstance) => void
    ): WebTorrentInstance;
    get(torrentId: string): WebTorrentInstance | null;
    remove(torrentId: string, opts?: { destroyStore?: boolean }, cb?: (err?: Error | null) => void): void;
    throttleDownload(rate: number): void;
    throttleUpload(rate: number): void;
    destroy(cb?: (err?: Error | null) => void): void;
  }
}

declare module 'parse-torrent' {
  export interface ParsedTorrent {
    infoHash?: string;
    name?: string;
    announce?: string[];
    files?: Array<{ path: string; name: string; length: number; offset: number }>;
    length?: number;
    pieceLength?: number;
  }
  export default function parseTorrent(torrentId: string | Buffer): ParsedTorrent;
  export function toMagnetURI(parsed: ParsedTorrent): string;
}
