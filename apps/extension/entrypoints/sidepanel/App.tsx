import { AudioLines, RefreshCw, ShieldCheck } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { WavRecorder } from './lib/wavRecorder.ts';
import { HistoryList } from './components/HistoryList.tsx';
import { NotetakerPanel } from './components/NotetakerPanel.tsx';
import { RecorderBar, type WorkflowState } from './components/RecorderBar.tsx';
import { TranscriptPanel } from './components/TranscriptPanel.tsx';
import {
  checkHealth,
  fetchNotes,
  refineTranscript,
  saveNote,
  transcribeAudio,
  type HealthResponse,
  type TranscriptNote,
} from './lib/api.ts';
import './lib/desktopBridge.ts';
import type { DesktopStatusInfo } from './lib/desktopBridge.ts';
import { insertTextIntoActiveTab } from './lib/insertText.ts';
import { MicrophoneError, VoiceRecorder } from './lib/recorder.ts';

type ActiveTab = 'dictation' | 'notetaker';

export default function App() {
  const isDesktopApp =
    typeof window !== 'undefined' && Boolean(window.zassistDesktop);
  const canInsertIntoPage =
    !isDesktopApp &&
    typeof chrome !== 'undefined' &&
    Boolean(chrome.tabs && chrome.scripting);

  const recorderRef = useRef<VoiceRecorder | null>(null);
  const wavRecorderRef = useRef<WavRecorder | null>(null);
  const timerRef = useRef<number | null>(null);
  const lastSavedSignatureRef = useRef<string>('');

  const [activeTab, setActiveTab] = useState<ActiveTab>('dictation');
  const [notetakerAutoStartToken, setNotetakerAutoStartToken] = useState(0);
  const [workflowState, setWorkflowState] = useState<WorkflowState>('idle');
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [micPermissionDenied, setMicPermissionDenied] = useState(false);

  const [originalTranscript, setOriginalTranscript] = useState('');
  const [refinedTranscript, setRefinedTranscript] = useState('');
  const [language, setLanguage] = useState<string | null>(null);

  const [copiedTarget, setCopiedTarget] = useState<'final' | 'original' | null>(
    null,
  );
  const [insertFeedback, setInsertFeedback] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [desktopStatus, setDesktopStatus] = useState<DesktopStatusInfo | null>(
    null,
  );

  const [notes, setNotes] = useState<TranscriptNote[]>([]);
  const [notesLoading, setNotesLoading] = useState(false);
  const [notesError, setNotesError] = useState<string | null>(null);
  const [isSavingNote, setIsSavingNote] = useState(false);

  const currentSignature = `${originalTranscript.trim()}::${refinedTranscript.trim()}`;
  const isSaved =
    Boolean(originalTranscript.trim()) &&
    lastSavedSignatureRef.current === currentSignature;
  const historyEnabled = isDesktopApp || Boolean(health?.supabaseConfigured);

  const stopTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const loadHistory = useCallback(
    async (canFetch: boolean) => {
      if (isDesktopApp && window.zassistDesktop) {
        setNotesLoading(true);
        setNotesError(null);
        try {
          const items = await window.zassistDesktop.listLocalNotes(20);
          setNotes(items);
        } catch (error) {
          setNotesError(
            error instanceof Error
              ? error.message
              : 'Failed to load local history.',
          );
        } finally {
          setNotesLoading(false);
        }
        return;
      }

      if (!canFetch) return;
      setNotesLoading(true);
      setNotesError(null);
      try {
        const items = await fetchNotes(15);
        setNotes(items);
      } catch (error) {
        setNotesError(
          error instanceof Error
            ? error.message
            : 'Failed to load transcript history.',
        );
      } finally {
        setNotesLoading(false);
      }
    },
    [isDesktopApp],
  );

  const refreshStatus = useCallback(async () => {
    if (isDesktopApp && window.zassistDesktop) {
      try {
        const status = await window.zassistDesktop.getStatus();
        setDesktopStatus(status);
        setHealthError(null);
      } catch (error) {
        setHealthError(
          error instanceof Error
            ? error.message
            : 'Could not read offline Whisper status.',
        );
      }
      void loadHistory(true);
      return;
    }

    setHealthError(null);
    try {
      const result = await checkHealth();
      setHealth(result);
      if (result.supabaseConfigured) {
        void loadHistory(true);
      }
    } catch (error) {
      setHealth(null);
      setHealthError(
        error instanceof Error ? error.message : 'Backend is unreachable.',
      );
    }
  }, [isDesktopApp, loadHistory]);

  const persistNote = useCallback(
    async (
      orig: string,
      refined: string,
      lang: string | null,
      source: 'dictation' | 'notetaker' = 'dictation',
    ) => {
      const trimmedOrig = orig.trim();
      const trimmedRefined = refined.trim();
      if (!trimmedOrig) return;

      const signature = `${trimmedOrig}::${trimmedRefined}`;
      if (lastSavedSignatureRef.current === signature) {
        return;
      }

      if (isDesktopApp && window.zassistDesktop) {
        setIsSavingNote(true);
        try {
          const created = await window.zassistDesktop.saveLocalNote({
            originalTranscript: trimmedOrig,
            refinedTranscript: trimmedRefined || null,
            language: lang ?? 'en',
            source,
          });
          lastSavedSignatureRef.current = signature;
          setNotes((prev) =>
            [created, ...prev.filter((item) => item.id !== created.id)].slice(
              0,
              20,
            ),
          );
          setNotesError(null);
        } catch (error) {
          setNotesError(
            error instanceof Error
              ? error.message
              : 'Could not save note locally.',
          );
        } finally {
          setIsSavingNote(false);
        }
        return;
      }

      if (!health?.supabaseConfigured) return;

      setIsSavingNote(true);
      try {
        const created = await saveNote({
          originalTranscript: trimmedOrig,
          refinedTranscript: trimmedRefined || null,
          language: lang,
        });
        lastSavedSignatureRef.current = signature;
        setNotes((prev) =>
          [created, ...prev.filter((item) => item.id !== created.id)].slice(
            0,
            15,
          ),
        );
        setNotesError(null);
      } catch (error) {
        setNotesError(
          error instanceof Error
            ? error.message
            : 'Could not save transcript to history.',
        );
      } finally {
        setIsSavingNote(false);
      }
    },
    [health?.supabaseConfigured, isDesktopApp],
  );

  const startRecordingSession = useCallback(
    async (widgetMode: 'hold' | 'locked' | 'manual' = 'manual') => {
      setErrorMessage(null);
      setMicPermissionDenied(false);
      setInsertFeedback(null);
      setStatusMessage(
        widgetMode === 'locked'
          ? 'Locked hands-free — press Z to stop…'
          : 'Listening…',
      );
      setElapsedSeconds(0);

      if (isDesktopApp && window.zassistDesktop) {
        const wavRecorder = wavRecorderRef.current;
        if (!wavRecorder || wavRecorder.active) return;

        try {
          await wavRecorder.start((level) => {
            window.zassistDesktop?.setWidgetState(
              widgetMode === 'locked' ? 'locked' : 'listening',
              level,
            );
          });
          setWorkflowState('recording');
          window.zassistDesktop.setWidgetState(
            widgetMode === 'locked' ? 'locked' : 'listening',
            0.05,
          );
          const startedAt = Date.now();
          stopTimer();
          timerRef.current = window.setInterval(() => {
            setElapsedSeconds(Math.floor((Date.now() - startedAt) / 1000));
          }, 250);
        } catch (error) {
          stopTimer();
          setWorkflowState('error');
          setStatusMessage(null);
          window.zassistDesktop.notifyRecorderStopped();
          if (error instanceof DOMException && error.name === 'NotAllowedError') {
            setMicPermissionDenied(true);
            setErrorMessage(
              'Microphone permission was denied. Enable microphone access in Windows Settings.',
            );
          } else {
            setErrorMessage(
              error instanceof Error
                ? error.message
                : 'Unable to start recording.',
            );
          }
        }
        return;
      }

      const recorder = recorderRef.current;
      if (!recorder || recorder.active) return;

      try {
        await recorder.start();
        setWorkflowState('recording');
        const startedAt = Date.now();
        stopTimer();
        timerRef.current = window.setInterval(() => {
          setElapsedSeconds(Math.floor((Date.now() - startedAt) / 1000));
        }, 250);
      } catch (error) {
        stopTimer();
        setWorkflowState('error');
        setStatusMessage(null);
        if (error instanceof MicrophoneError) {
          setErrorMessage(error.message);
          setMicPermissionDenied(error.isPermissionDenied);
        } else {
          setErrorMessage('Unable to start recording.');
        }
      }
    },
    [isDesktopApp, stopTimer],
  );

  const stopRecordingSession = useCallback(
    async (autoPaste = false) => {
      stopTimer();
      setErrorMessage(null);

      if (isDesktopApp && window.zassistDesktop) {
        const wavRecorder = wavRecorderRef.current;
        if (!wavRecorder || !wavRecorder.active) {
          window.zassistDesktop.notifyRecorderStopped();
          return;
        }

        setWorkflowState('transcribing');
        setStatusMessage('Transcribing & saving offline…');
        window.zassistDesktop.setWidgetState('processing');

        try {
          const { wavBytes } = await wavRecorder.stop();
          const result = await window.zassistDesktop.completeDictation(
            wavBytes,
            autoPaste,
          );

          setOriginalTranscript(result.originalTranscript);
          setRefinedTranscript(result.refinedTranscript);
          setLanguage(result.language || 'en');
          lastSavedSignatureRef.current = `${result.originalTranscript.trim()}::${result.refinedTranscript.trim()}`;
          setNotes((prev) =>
            [
              result.note,
              ...prev.filter((item) => item.id !== result.note.id),
            ].slice(0, 20),
          );
          setNotesError(null);

          if (autoPaste && result.originalTranscript.trim()) {
            setStatusMessage('Exact verbatim text inserted & saved to history.');
          } else {
            setStatusMessage('Saved offline & copied to clipboard.');
          }
          setWorkflowState('success');
        } catch (error) {
          setWorkflowState('error');
          setStatusMessage(null);
          setErrorMessage(
            error instanceof Error
              ? error.message
              : 'Offline transcription failed.',
          );
        } finally {
          window.zassistDesktop.notifyRecorderStopped();
        }
        return;
      }

      const recorder = recorderRef.current;
      if (!recorder) return;

      setWorkflowState('transcribing');
      setStatusMessage('Uploading and transcribing with Gemini…');

      try {
        const { blob, mimeType } = await recorder.stop();
        const result = await transcribeAudio(blob, mimeType);

        setOriginalTranscript(result.transcript);
        setRefinedTranscript('');
        setLanguage(result.language);
        lastSavedSignatureRef.current = '';
        setWorkflowState('success');
        setStatusMessage('Transcript ready. Refine or insert into the page.');
      } catch (error) {
        setWorkflowState('error');
        setStatusMessage(null);
        setErrorMessage(
          error instanceof Error ? error.message : 'Transcription failed.',
        );
      }
    },
    [isDesktopApp, persistNote, stopTimer],
  );

  useEffect(() => {
    recorderRef.current = new VoiceRecorder();
    wavRecorderRef.current = new WavRecorder();
    void refreshStatus();

    const unsubscribe = window.zassistDesktop?.onRecorderCommand((command) => {
      if (command.action === 'start') {
        void startRecordingSession(command.mode);
      } else if (command.action === 'stop') {
        void stopRecordingSession(command.autoPaste);
      } else if (command.action === 'cancel') {
        stopTimer();
        wavRecorderRef.current?.cleanup();
        setWorkflowState('idle');
        setStatusMessage('Cancelled short tap.');
        window.zassistDesktop?.notifyRecorderStopped();
      }
    });

    const unsubscribeSwitchTab = window.zassistDesktop?.onSwitchTab((tab) => {
      setActiveTab(tab);
    });

    const unsubscribeStartNotetaker = window.zassistDesktop?.onStartNotetaker(() => {
      setActiveTab('notetaker');
      setNotetakerAutoStartToken((n) => n + 1);
    });

    return () => {
      unsubscribe?.();
      unsubscribeSwitchTab?.();
      unsubscribeStartNotetaker?.();
      stopTimer();
      recorderRef.current?.cleanup();
      wavRecorderRef.current?.cleanup();
    };
  }, [refreshStatus, startRecordingSession, stopRecordingSession, stopTimer]);

  const handleRefine = async () => {
    const source = originalTranscript.trim();
    if (!source) return;

    setErrorMessage(null);
    setInsertFeedback(null);
    setWorkflowState('refining');
    setStatusMessage(
      isDesktopApp
        ? 'Refining grammar and clarity offline…'
        : 'Refining grammar and clarity with Gemini…',
    );

    try {
      if (isDesktopApp && window.zassistDesktop) {
        const result = await window.zassistDesktop.refineOffline(source, false);
        setRefinedTranscript(result.refinedTranscript);
        setWorkflowState('success');
        setStatusMessage('Refined transcript ready.');
        await persistNote(
          source,
          result.refinedTranscript,
          language ?? 'en',
          'dictation',
        );
        return;
      }

      const result = await refineTranscript(source);
      setRefinedTranscript(result.refinedTranscript);
      setWorkflowState('success');
      setStatusMessage('Refined transcript ready.');
      await persistNote(source, result.refinedTranscript, language, 'dictation');
    } catch (error) {
      setWorkflowState('error');
      setStatusMessage(null);
      setErrorMessage(
        error instanceof Error ? error.message : 'Failed to refine transcript.',
      );
    }
  };

  const copyText = async (text: string) => {
    if (window.zassistDesktop) {
      await window.zassistDesktop.copyText(text);
      return;
    }
    await navigator.clipboard.writeText(text);
  };

  const handleCopy = async (text: string, target: 'final' | 'original') => {
    if (!text.trim()) return;
    try {
      await copyText(text);
      setCopiedTarget(target);
      window.setTimeout(() => {
        setCopiedTarget((current) => (current === target ? null : current));
      }, 1600);
      void persistNote(originalTranscript, refinedTranscript, language);
    } catch {
      setErrorMessage(
        'Clipboard access was blocked. Please select and copy manually.',
      );
    }
  };

  const handleInsert = async (text: string) => {
    setInsertFeedback(null);
    const result = await insertTextIntoActiveTab(text);
    if (result.ok) {
      setInsertFeedback({
        ok: true,
        message: `Inserted into ${result.targetDescription || 'active field'}.`,
      });
      void persistNote(originalTranscript, refinedTranscript, language);
    } else {
      setInsertFeedback({
        ok: false,
        message:
          result.error ||
          'Could not insert into this webpage. Use Copy Text to paste manually.',
      });
    }
  };

  const handleOpenMicPermissionTab = () => {
    if (window.zassistDesktop) {
      void window.zassistDesktop.openMicSettings();
      return;
    }
    if (typeof chrome !== 'undefined' && chrome.runtime && chrome.tabs) {
      const url = chrome.runtime.getURL('/mic-permission.html');
      void chrome.tabs.create({ url });
    }
  };

  const handleSelectNote = (note: TranscriptNote) => {
    setActiveTab('dictation');
    setOriginalTranscript(note.originalTranscript);
    setRefinedTranscript(note.refinedTranscript ?? '');
    setLanguage(note.language);
    lastSavedSignatureRef.current = `${note.originalTranscript.trim()}::${(note.refinedTranscript ?? '').trim()}`;
    setInsertFeedback(null);
    setErrorMessage(null);
    setWorkflowState('success');
    setStatusMessage('Loaded transcript from history.');
  };

  return (
    <div className="min-h-screen bg-[#F8F7F4] px-3.5 py-4 text-zinc-900">
      <div className="mx-auto max-w-md space-y-3.5">
        {/* Header */}
        <header className="flex items-center justify-between gap-2 px-0.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-teal-600 text-white shadow-xs">
              <AudioLines className="h-4 w-4" />
            </div>
            <div>
              <h1 className="text-sm font-bold tracking-tight text-zinc-900">
                ZAssist
              </h1>
              <p className="text-[11px] text-zinc-500">
                {isDesktopApp
                  ? 'Speak naturally. Copy anywhere.'
                  : 'Speak naturally. Insert anywhere.'}
              </p>
            </div>
          </div>

          {isDesktopApp ? (
            <button
              type="button"
              onClick={() => void refreshStatus()}
              title={
                desktopStatus?.offlineWhisperReady
                  ? `Offline Whisper (${desktopStatus.modelName}) ready`
                  : 'Offline Whisper binary or model missing'
              }
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                desktopStatus?.offlineWhisperReady
                  ? 'border-emerald-200 bg-emerald-50/90 text-emerald-800 hover:bg-emerald-100/70'
                  : 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
              }`}
            >
              <ShieldCheck className="h-3 w-3 text-emerald-600" />
              {desktopStatus?.offlineWhisperReady
                ? 'Offline Ready'
                : 'Setup Needed'}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void refreshStatus()}
              title={
                health
                  ? `Backend online (${health.geminiModel})`
                  : healthError || 'Check backend connection'
              }
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                health?.ok
                  ? 'border-teal-200 bg-teal-50/80 text-teal-800 hover:bg-teal-100/70'
                  : 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  health?.ok ? 'bg-teal-600' : 'bg-amber-500'
                }`}
              />
              {health?.ok ? 'Connected' : 'Offline'}
              <RefreshCw className="h-2.5 w-2.5 opacity-60" />
            </button>
          )}
        </header>

        {/* Desktop Mode Tab Switcher */}
        {isDesktopApp ? (
          <nav
            className="grid grid-cols-2 gap-1 rounded-xl border border-zinc-200/90 bg-[#EFECE5] p-1"
            aria-label="ZAssist modes"
          >
            <button
              type="button"
              onClick={() => setActiveTab('dictation')}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                activeTab === 'dictation'
                  ? 'bg-white text-zinc-900 shadow-xs'
                  : 'text-zinc-600 hover:text-zinc-900'
              }`}
            >
              Dictation
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('notetaker')}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                activeTab === 'notetaker'
                  ? 'bg-white text-zinc-900 shadow-xs'
                  : 'text-zinc-600 hover:text-zinc-900'
              }`}
            >
              Notetaker & Think
            </button>
          </nav>
        ) : null}

        {healthError ? (
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
            {healthError}
          </div>
        ) : !isDesktopApp && health && !health.geminiConfigured ? (
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
            Backend is running, but `GEMINI_API_KEY` is not configured in `.env` yet.
          </div>
        ) : null}

        {isDesktopApp && activeTab === 'notetaker' ? (
          <>
            <NotetakerPanel
              autoStartToken={notetakerAutoStartToken}
              onSaveSessionNote={async (raw, structured) => {
                await persistNote(raw, structured, 'en', 'notetaker');
              }}
              onCopyText={copyText}
            />

            <HistoryList
              notes={notes}
              loading={notesLoading}
              error={notesError}
              supabaseConfigured={historyEnabled}
              onRefresh={() => void loadHistory(historyEnabled)}
              onSelectNote={handleSelectNote}
              onCopyNote={copyText}
            />
          </>
        ) : (
          <>
            {isDesktopApp ? (
              <div className="rounded-xl border border-teal-200/80 bg-teal-50/60 px-3 py-2 text-[11px] leading-relaxed text-teal-900">
                <strong>Alt + Z Shortcut:</strong> Hold to dictate verbatim · Hold
                Alt + press Z twice (500ms) to lock · Press Z to stop.
              </div>
            ) : null}

            <RecorderBar
              workflowState={workflowState}
              elapsedSeconds={elapsedSeconds}
              statusMessage={statusMessage}
              errorMessage={errorMessage}
              micPermissionDenied={micPermissionDenied}
              isDesktopApp={isDesktopApp}
              onStartRecording={() => void startRecordingSession('manual')}
              onStopRecording={() => void stopRecordingSession(false)}
              onOpenMicPermissionTab={handleOpenMicPermissionTab}
            />

            <TranscriptPanel
              originalTranscript={originalTranscript}
              refinedTranscript={refinedTranscript}
              language={language}
              workflowState={workflowState}
              isSaved={isSaved}
              isSaving={isSavingNote}
              supabaseConfigured={historyEnabled}
              canInsertIntoPage={canInsertIntoPage}
              copiedTarget={copiedTarget}
              insertFeedback={insertFeedback}
              onOriginalChange={(val) => {
                setOriginalTranscript(val);
                setInsertFeedback(null);
              }}
              onRefinedChange={(val) => {
                setRefinedTranscript(val);
                setInsertFeedback(null);
              }}
              onRefine={() => void handleRefine()}
              onCopy={(text, target) => void handleCopy(text, target)}
              onInsert={(text) => void handleInsert(text)}
              onSaveNote={() =>
                void persistNote(originalTranscript, refinedTranscript, language)
              }
            />

            <HistoryList
              notes={notes}
              loading={notesLoading}
              error={notesError}
              supabaseConfigured={historyEnabled}
              onRefresh={() => void loadHistory(historyEnabled)}
              onSelectNote={handleSelectNote}
              onCopyNote={copyText}
            />
          </>
        )}
      </div>
    </div>
  );
}
