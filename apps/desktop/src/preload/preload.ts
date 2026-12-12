import { contextBridge, ipcRenderer } from 'electron';

type DesktopWidgetState =
  | 'idle'
  | 'listening'
  | 'locked'
  | 'processing'
  | 'notetaker';

interface DesktopRecorderCommand {
  action: 'start' | 'stop' | 'cancel';
  mode: 'hold' | 'locked' | 'manual';
  autoPaste: boolean;
}

interface DesktopStatusInfo {
  offlineWhisperReady: boolean;
  modelName: string;
  hotkeysEnabled: boolean;
}

interface DesktopNoteItem {
  id: string;
  originalTranscript: string;
  refinedTranscript: string | null;
  language: string | null;
  createdAt: string;
  source?: 'dictation' | 'notetaker';
}

interface CompleteDictationResult {
  originalTranscript: string;
  refinedTranscript: string;
  language: string;
  contextMode: 'technical' | 'prose';
  note: DesktopNoteItem;
}

contextBridge.exposeInMainWorld('zassistDesktop', {
  isDesktop: true as const,
  platform: process.platform,
  copyText: (text: string): Promise<void> =>
    ipcRenderer.invoke('zassist:copy-text', text),
  openMicSettings: (): Promise<void> =>
    ipcRenderer.invoke('zassist:open-mic-settings'),
  getStatus: (): Promise<DesktopStatusInfo> =>
    ipcRenderer.invoke('zassist:get-status'),
  transcribeOfflineWav: (
    wavBytes: Uint8Array,
  ): Promise<{ transcript: string; language: string }> =>
    ipcRenderer.invoke('zassist:transcribe-offline-wav', wavBytes),
  refineOffline: (
    transcript: string,
    useActiveContext = true,
  ): Promise<{ refinedTranscript: string; contextMode: 'technical' | 'prose' }> =>
    ipcRenderer.invoke('zassist:refine-offline', transcript, useActiveContext),
  completeDictation: (
    wavBytes: Uint8Array,
    autoPaste = true,
  ): Promise<CompleteDictationResult> =>
    ipcRenderer.invoke('zassist:complete-dictation', { wavBytes, autoPaste }),
  structureNotesOffline: (
    rawNotes: string,
  ): Promise<{ structuredNotes: string }> =>
    ipcRenderer.invoke('zassist:structure-notes-offline', rawNotes),
  autoPaste: (text: string): Promise<void> =>
    ipcRenderer.invoke('zassist:auto-paste', text),
  listLocalNotes: (limit = 20): Promise<DesktopNoteItem[]> =>
    ipcRenderer.invoke('zassist:list-local-notes', limit),
  saveLocalNote: (input: {
    originalTranscript: string;
    refinedTranscript?: string | null;
    language?: string | null;
    source?: 'dictation' | 'notetaker';
  }): Promise<DesktopNoteItem> =>
    ipcRenderer.invoke('zassist:save-local-note', input),
  setWidgetState: (state: DesktopWidgetState, level = 0): void => {
    ipcRenderer.send('zassist:set-widget-state', { state, level });
  },
  notifyRecorderStopped: (): void => {
    ipcRenderer.send('zassist:recorder-stopped');
  },
  onRecorderCommand: (
    callback: (command: DesktopRecorderCommand) => void,
  ): (() => void) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      command: DesktopRecorderCommand,
    ) => {
      callback(command);
    };
    ipcRenderer.on('zassist:recorder-command', handler);
    return () => {
      ipcRenderer.removeListener('zassist:recorder-command', handler);
    };
  },
  onSwitchTab: (
    callback: (tab: 'dictation' | 'notetaker') => void,
  ): (() => void) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      tab: 'dictation' | 'notetaker',
    ) => {
      callback(tab);
    };
    ipcRenderer.on('zassist:switch-tab', handler);
    return () => {
      ipcRenderer.removeListener('zassist:switch-tab', handler);
    };
  },
  onStartNotetaker: (callback: () => void): (() => void) => {
    const handler = () => callback();
    ipcRenderer.on('zassist:start-notetaker-now', handler);
    return () => {
      ipcRenderer.removeListener('zassist:start-notetaker-now', handler);
    };
  },
});
