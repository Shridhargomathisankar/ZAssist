import { contextBridge, ipcRenderer } from 'electron';

export type WidgetVisualState =
  | 'idle'
  | 'listening'
  | 'locked'
  | 'processing'
  | 'notetaker';
export type ChimeKind = 'start' | 'lock' | 'stop';

export interface WidgetStatePayload {
  state: WidgetVisualState;
  level?: number;
  elapsedSeconds?: number;
}

export interface WidgetInsertedPayload {
  text: string;
}

export interface WidgetHistoryItem {
  id: string;
  originalTranscript: string;
  refinedTranscript: string | null;
  language: string | null;
  createdAt: string;
  source?: 'dictation' | 'notetaker';
}

contextBridge.exposeInMainWorld('zassistWidget', {
  toggleRecording: (): Promise<void> =>
    ipcRenderer.invoke('zassist:widget-toggle-recording'),
  openDashboard: (): Promise<void> =>
    ipcRenderer.invoke('zassist:widget-open-dashboard'),
  startNotetaker: (): Promise<void> =>
    ipcRenderer.invoke('zassist:widget-start-notetaker'),
  quitApp: (): Promise<void> =>
    ipcRenderer.invoke('zassist:widget-quit'),
  copyText: (text: string): Promise<void> =>
    ipcRenderer.invoke('zassist:copy-text', text),
  getRecentHistory: (): Promise<WidgetHistoryItem[]> =>
    ipcRenderer.invoke('zassist:widget-get-recent'),
  resizeWindow: (width: number, height: number): Promise<void> =>
    ipcRenderer.invoke('zassist:widget-resize', { width, height }),
  onStateChange: (cb: (payload: WidgetStatePayload) => void): (() => void) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      payload: WidgetStatePayload,
    ) => cb(payload);
    ipcRenderer.on('zassist:widget-state', handler);
    return () => ipcRenderer.removeListener('zassist:widget-state', handler);
  },
  onChime: (cb: (kind: ChimeKind) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, kind: ChimeKind) =>
      cb(kind);
    ipcRenderer.on('zassist:widget-chime', handler);
    return () => ipcRenderer.removeListener('zassist:widget-chime', handler);
  },
  onInserted: (cb: (payload: WidgetInsertedPayload) => void): (() => void) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      payload: WidgetInsertedPayload,
    ) => cb(payload);
    ipcRenderer.on('zassist:widget-inserted', handler);
    return () => ipcRenderer.removeListener('zassist:widget-inserted', handler);
  },
  onOpenMenu: (cb: () => void): (() => void) => {
    const handler = () => cb();
    ipcRenderer.on('zassist:widget-open-menu', handler);
    return () =>
      ipcRenderer.removeListener('zassist:widget-open-menu', handler);
  },
  onHistoryUpdated: (cb: () => void): (() => void) => {
    const handler = () => cb();
    ipcRenderer.on('zassist:widget-history-updated', handler);
    return () =>
      ipcRenderer.removeListener('zassist:widget-history-updated', handler);
  },
});
