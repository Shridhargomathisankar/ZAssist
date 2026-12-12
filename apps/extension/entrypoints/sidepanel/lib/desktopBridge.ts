export type DesktopWidgetState =
  | 'idle'
  | 'listening'
  | 'locked'
  | 'processing'
  | 'notetaker';

export interface DesktopRecorderCommand {
  action: 'start' | 'stop' | 'cancel';
  mode: 'hold' | 'locked' | 'manual';
  autoPaste: boolean;
}

export interface DesktopStatusInfo {
  offlineWhisperReady: boolean;
  modelName: string;
  hotkeysEnabled: boolean;
}

export interface DesktopNoteItem {
  id: string;
  originalTranscript: string;
  refinedTranscript: string | null;
  language: string | null;
  createdAt: string;
  source?: 'dictation' | 'notetaker';
}

export interface CompleteDictationResult {
  originalTranscript: string;
  refinedTranscript: string;
  language: string;
  contextMode: 'technical' | 'prose';
  note: DesktopNoteItem;
}

export interface ZAssistDesktopBridge {
  isDesktop: true;
  platform: string;
  copyText: (text: string) => Promise<void>;
  openMicSettings: () => Promise<void>;
  getStatus: () => Promise<DesktopStatusInfo>;
  transcribeOfflineWav: (
    wavBytes: Uint8Array,
  ) => Promise<{ transcript: string; language: string }>;
  refineOffline: (
    transcript: string,
    useActiveContext?: boolean,
  ) => Promise<{ refinedTranscript: string; contextMode: 'technical' | 'prose' }>;
  completeDictation: (
    wavBytes: Uint8Array,
    autoPaste?: boolean,
  ) => Promise<CompleteDictationResult>;
  structureNotesOffline: (rawNotes: string) => Promise<{ structuredNotes: string }>;
  autoPaste: (text: string) => Promise<void>;
  listLocalNotes: (limit?: number) => Promise<DesktopNoteItem[]>;
  saveLocalNote: (input: {
    originalTranscript: string;
    refinedTranscript?: string | null;
    language?: string | null;
    source?: 'dictation' | 'notetaker';
  }) => Promise<DesktopNoteItem>;
  setWidgetState: (state: DesktopWidgetState, level?: number) => void;
  notifyRecorderStopped: () => void;
  onRecorderCommand: (
    callback: (command: DesktopRecorderCommand) => void,
  ) => () => void;
  onSwitchTab: (
    callback: (tab: 'dictation' | 'notetaker') => void,
  ) => () => void;
  onStartNotetaker: (callback: () => void) => () => void;
}

declare global {
  interface Window {
    zassistDesktop?: ZAssistDesktopBridge;
  }
}

export {};
