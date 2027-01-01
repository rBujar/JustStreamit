declare module 'electron' {
  export interface OpenDialogOptions {
    title?: string;
    properties?: Array<'openFile' | 'openDirectory' | 'createDirectory' | 'multiSelections'>;
    filters?: Array<{ name: string; extensions: string[] }>;
  }

  export interface OpenDialogReturnValue {
    canceled: boolean;
    filePaths: string[];
  }

  export interface IpcMainInvokeEvent {
    sender: unknown;
  }

  export interface WebContents {
    setWindowOpenHandler(handler: (details: { url: string }) => { action: 'deny' | 'allow' }): void;
    on(event: 'will-navigate', listener: (event: { preventDefault(): void }, url: string) => void): this;
    send(channel: string, ...args: unknown[]): void;
  }

  export interface BrowserWindowConstructorOptions {
    width?: number;
    height?: number;
    minWidth?: number;
    minHeight?: number;
    backgroundColor?: string;
    title?: string;
    icon?: string;
    titleBarStyle?: 'default' | 'hidden' | 'hiddenInset';
    autoHideMenuBar?: boolean;
    webPreferences?: {
      preload?: string;
      contextIsolation?: boolean;
      nodeIntegration?: boolean;
      sandbox?: boolean;
      webSecurity?: boolean;
    };
  }

  export class BrowserWindow {
    static getAllWindows(): BrowserWindow[];
    webContents: WebContents;
    constructor(options?: BrowserWindowConstructorOptions);
    loadURL(url: string): Promise<void>;
    loadFile(filePath: string): Promise<void>;
    isDestroyed(): boolean;
    on(event: string, listener: (...args: unknown[]) => void): this;
  }

  export const app: {
    whenReady(): Promise<void>;
    getPath(name: 'userData' | 'temp' | 'downloads' | 'home'): string;
    getAppPath(): string;
    on(event: string, listener: (...args: unknown[]) => void): void;
    quit(): void;
  };

  export const dialog: {
    showOpenDialog(window: BrowserWindow, options: OpenDialogOptions): Promise<OpenDialogReturnValue>;
  };

  export const ipcMain: {
    handle(channel: string, listener: (event: IpcMainInvokeEvent, ...args: any[]) => unknown): void;
  };

  export const ipcRenderer: {
    invoke(channel: string, ...args: unknown[]): Promise<any>;
    on(channel: string, listener: (event: unknown, ...args: any[]) => void): void;
    removeListener(channel: string, listener: (...args: any[]) => void): void;
  };

  export const contextBridge: {
    exposeInMainWorld(apiKey: string, api: Record<string, unknown>): void;
  };

  export interface OnHeadersReceivedListenerDetails {
    responseHeaders?: Record<string, string[]>;
  }

  export interface HeadersReceivedResponse {
    cancel?: boolean;
    responseHeaders?: Record<string, string[]>;
  }

  export const session: {
    defaultSession: {
      webRequest: {
        onHeadersReceived(
          filter: { urls: string[] },
          listener: (
            details: OnHeadersReceivedListenerDetails,
            callback: (response: HeadersReceivedResponse) => void
          ) => void
        ): void;
      };
    };
  };

  export const shell: {
    openExternal(url: string): Promise<void>;
  };
}
