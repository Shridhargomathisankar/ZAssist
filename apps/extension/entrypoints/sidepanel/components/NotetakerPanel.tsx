import {
  BookmarkCheck,
  Check,
  Copy,
  FileText,
  Loader2,
  Mic,
  Pause,
  Play,
  Sparkles,
  Square,
  Trash2,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { WavRecorder } from '../lib/wavRecorder.ts';

interface NotetakerPanelProps {
  autoStartToken?: number;
  onSaveSessionNote: (rawNotes: string, structuredNotes: string) => Promise<void>;
  onCopyText: (text: string) => Promise<void>;
}

const CHUNK_INTERVAL_MS = 15_000;

function formatClock(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function NotetakerPanel({
  autoStartToken = 0,
  onSaveSessionNote,
  onCopyText,
}: NotetakerPanelProps) {
  const recorderRef = useRef<WavRecorder | null>(null);
  const clockTimerRef = useRef<number | null>(null);
  const chunkTimerRef = useRef<number | null>(null);
  const elapsedRef = useRef(0);
  const isTranscribingChunkRef = useRef(false);

  const [sessionState, setSessionState] = useState<
    'idle' | 'recording' | 'paused' | 'processing'
  >('idle');
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [rawNotes, setRawNotes] = useState('');
  const [structuredNotes, setStructuredNotes] = useState('');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isStructuring, setIsStructuring] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);

  const clearTimers = () => {
    if (clockTimerRef.current !== null) {
      window.clearInterval(clockTimerRef.current);
      clockTimerRef.current = null;
    }
    if (chunkTimerRef.current !== null) {
      window.clearInterval(chunkTimerRef.current);
      chunkTimerRef.current = null;
    }
  };

  useEffect(() => {
    recorderRef.current = new WavRecorder();
    return () => {
      clearTimers();
      recorderRef.current?.cleanup();
      window.zassistDesktop?.setWidgetState('idle', 0);
      handledAutoStartRef.current = 0;
    };
  }, []);

  const appendTimestampedText = (text: string, atSeconds: number) => {
    const clean = text.trim();
    if (!clean) return;
    const stamp = `[${formatClock(atSeconds)}]`;
    setRawNotes((prev) => (prev.trim() ? `${prev.trim()}\n${stamp} ${clean}` : `${stamp} ${clean}`));
    setSaved(false);
  };

  const transcribeChunk = async () => {
    const recorder = recorderRef.current;
    const desktop = window.zassistDesktop;
    if (!recorder || !desktop || isTranscribingChunkRef.current || recorder.isPaused) {
      return;
    }

    const chunk = recorder.drainChunk();
    if (!chunk) return;

    isTranscribingChunkRef.current = true;
    const stampSeconds = elapsedRef.current;
    setStatusMessage('Transcribing 15s live chunk offline…');

    try {
      const result = await desktop.transcribeOfflineWav(chunk.wavBytes);
      if (result.transcript.trim()) {
        appendTimestampedText(result.transcript, stampSeconds);
        setStatusMessage('Live session active (chunk synced)');
      } else {
        setStatusMessage('Listening…');
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Chunk transcription failed.',
      );
    } finally {
      isTranscribingChunkRef.current = false;
    }
  };

  const handleStart = async () => {
    const recorder = recorderRef.current;
    if (!recorder || recorder.active) return;

    setErrorMessage(null);
    setStatusMessage('Listening — live transcription runs every 15s…');
    elapsedRef.current = 0;
    setElapsedSeconds(0);

    try {
      await recorder.start();
      setSessionState('recording');
      window.zassistDesktop?.setWidgetState('notetaker', 0);

      clockTimerRef.current = window.setInterval(() => {
        if (!recorder.isPaused) {
          elapsedRef.current += 1;
          setElapsedSeconds(elapsedRef.current);
        }
      }, 1000);

      chunkTimerRef.current = window.setInterval(() => {
        void transcribeChunk();
      }, CHUNK_INTERVAL_MS);
    } catch (err) {
      clearTimers();
      recorder.cleanup();
      setSessionState('idle');
      setStatusMessage(null);
      setErrorMessage(
        err instanceof Error ? err.message : 'Could not start microphone session.',
      );
    }
  };

  const handlePauseToggle = () => {
    const recorder = recorderRef.current;
    if (!recorder || !recorder.active) return;

    if (recorder.isPaused) {
      recorder.resume();
      setSessionState('recording');
      window.zassistDesktop?.setWidgetState('notetaker', 0);
      setStatusMessage('Session resumed — transcribing every 15s…');
    } else {
      recorder.pause();
      setSessionState('paused');
      setStatusMessage('Session paused.');
    }
  };

  const handleStop = async () => {
    const recorder = recorderRef.current;
    const desktop = window.zassistDesktop;
    if (!recorder || !recorder.active) return;

    clearTimers();
    setSessionState('processing');
    setStatusMessage('Transcribing final audio segment…');

    try {
      const stampSeconds = elapsedRef.current;
      const finalAudio = await recorder.stop();
      if (desktop && finalAudio.wavBytes.byteLength > 512) {
        const res = await desktop.transcribeOfflineWav(finalAudio.wavBytes);
        if (res.transcript.trim()) {
          appendTimestampedText(res.transcript, stampSeconds);
        }
      }
      setStatusMessage('Session finished. Click Structure & Clean Notes to organize.');
    } catch (err) {
      // Short final tail chunk after 15s flush is safe to ignore if earlier chunks exist
      if (!rawNotes.trim()) {
        setErrorMessage(
          err instanceof Error ? err.message : 'Failed to stop recording.',
        );
      } else {
        setStatusMessage('Session finished.');
      }
    } finally {
      setSessionState('idle');
      window.zassistDesktop?.setWidgetState('idle', 0);
    }
  };

  const handleStructure = async () => {
    const desktop = window.zassistDesktop;
    if (!desktop || !rawNotes.trim()) return;

    setErrorMessage(null);
    setIsStructuring(true);
    try {
      const result = await desktop.structureNotesOffline(rawNotes);
      setStructuredNotes(result.structuredNotes);
      setSaved(false);
      setStatusMessage('Structured notes ready.');
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Could not structure notes.',
      );
    } finally {
      setIsStructuring(false);
    }
  };

  const handleSave = async () => {
    if (!rawNotes.trim()) return;
    setIsSaving(true);
    try {
      await onSaveSessionNote(rawNotes, structuredNotes);
      setSaved(true);
    } finally {
      setIsSaving(false);
    }
  };

  const handleCopy = async () => {
    const output = (structuredNotes || rawNotes).trim();
    if (!output) return;
    await onCopyText(output);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  const handleClear = () => {
    setRawNotes('');
    setStructuredNotes('');
    setSaved(false);
    setErrorMessage(null);
    setStatusMessage(null);
  };

  const handledAutoStartRef = useRef(0);

  useEffect(() => {
    if (autoStartToken > handledAutoStartRef.current) {
      handledAutoStartRef.current = autoStartToken;
      if (!recorderRef.current?.active) {
        void handleStart();
      }
    }
  }, [autoStartToken]);

  const isRunning = sessionState === 'recording' || sessionState === 'paused';

  return (
    <div className="space-y-3">
      {/* Prominent Live Notetaker Banner */}
      {isRunning ? (
        <div
          role="status"
          aria-live="polite"
          className={`flex items-center justify-between gap-3 rounded-2xl border px-4 py-3 shadow-xs ${
            sessionState === 'recording'
              ? 'border-teal-600/40 bg-teal-950 text-white'
              : 'border-amber-300 bg-amber-50 text-amber-950'
          }`}
        >
          <div className="flex items-center gap-2.5">
            <span
              className={`inline-flex h-3 w-3 rounded-full ${
                sessionState === 'recording'
                  ? 'bg-rose-500 animate-pulse'
                  : 'bg-amber-500'
              }`}
            />
            <div>
              <p className="text-[11px] font-bold tracking-wider uppercase">
                {sessionState === 'recording'
                  ? 'NOTETAKER RECORDING IN PROGRESS'
                  : 'NOTETAKER PAUSED'}
              </p>
              <p
                className={`text-[11px] ${
                  sessionState === 'recording' ? 'text-teal-200' : 'text-amber-800'
                }`}
              >
                Live transcript updates every 15 seconds
              </p>
            </div>
          </div>

          <span className="font-mono text-lg font-bold tabular-nums tracking-tight">
            {formatClock(elapsedSeconds)}
          </span>
        </div>
      ) : null}

      {/* Session Control Card */}
      <section className="rounded-2xl border border-zinc-200/90 bg-white p-4 shadow-xs">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              {sessionState === 'recording' ? (
                <span className="inline-flex h-2.5 w-2.5 rounded-full bg-rose-500 animate-pulse" />
              ) : sessionState === 'paused' ? (
                <span className="inline-flex h-2.5 w-2.5 rounded-full bg-amber-500" />
              ) : sessionState === 'processing' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-teal-600" />
              ) : (
                <span className="inline-flex h-2 w-2 rounded-full bg-emerald-600" />
              )}
              <span className="text-xs font-semibold uppercase tracking-wide text-zinc-700">
                {sessionState === 'recording'
                  ? `Live Notetaker · ${formatClock(elapsedSeconds)}`
                  : sessionState === 'paused'
                    ? `Paused · ${formatClock(elapsedSeconds)}`
                    : sessionState === 'processing'
                      ? 'Finalizing notes'
                      : 'Notetaker & Think'}
              </span>
            </div>
            <p className="mt-1 text-xs text-zinc-500">
              {statusMessage ||
                'Continuous offline capture with 15s live timestamped chunks.'}
            </p>
          </div>

          <div className="flex items-center gap-1.5">
            {isRunning ? (
              <>
                <button
                  type="button"
                  onClick={handlePauseToggle}
                  className="inline-flex items-center gap-1 rounded-xl border border-zinc-300 bg-white px-3 py-2 text-xs font-semibold text-zinc-800 hover:bg-zinc-50"
                >
                  {sessionState === 'paused' ? (
                    <>
                      <Play className="h-3.5 w-3.5" />
                      Resume
                    </>
                  ) : (
                    <>
                      <Pause className="h-3.5 w-3.5" />
                      Pause
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => void handleStop()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-zinc-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-zinc-800"
                >
                  <Square className="h-3.5 w-3.5 fill-current" />
                  Stop
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={sessionState === 'processing'}
                onClick={() => void handleStart()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-teal-600 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
              >
                <Mic className="h-3.5 w-3.5" />
                Start Session
              </button>
            )}
          </div>
        </div>

        {errorMessage ? (
          <p className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
            {errorMessage}
          </p>
        ) : null}
      </section>

      {/* Timestamped Raw Session Transcript */}
      <section className="rounded-2xl border border-zinc-200/80 bg-[#F3F1EC] p-3.5">
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <FileText className="h-3.5 w-3.5 text-zinc-600" />
            <h2 className="text-xs font-semibold uppercase tracking-wide text-zinc-600">
              Timestamped Raw Notes
            </h2>
          </div>

          <div className="flex items-center gap-1.5">
            {rawNotes.trim() && !isRunning ? (
              <button
                type="button"
                onClick={handleClear}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-zinc-500 hover:bg-zinc-200/70 hover:text-zinc-800"
                title="Clear session"
              >
                <Trash2 className="h-3 w-3" />
                Clear
              </button>
            ) : null}

            <button
              type="button"
              disabled={!rawNotes.trim() || isStructuring || sessionState === 'processing'}
              onClick={() => void handleStructure()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-2.5 py-1 text-xs font-medium text-white hover:bg-zinc-800 disabled:opacity-40"
            >
              {isStructuring ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5 text-emerald-400" />
              )}
              Structure & Clean Notes
            </button>
          </div>
        </div>

        <textarea
          value={rawNotes}
          onChange={(e) => {
            setRawNotes(e.target.value);
            setSaved(false);
          }}
          rows={5}
          placeholder="[00:15] Live spoken ideas, meeting notes, and brainstorms will stream here..."
          className="w-full resize-y rounded-xl border border-zinc-200/70 bg-white/80 p-2.5 text-xs leading-relaxed text-zinc-800 placeholder:text-zinc-400 focus:border-teal-600 focus:bg-white focus:outline-none"
        />
      </section>

      {/* Structured Notes & Action Items */}
      <section className="rounded-2xl border border-zinc-200/90 bg-white p-3.5 shadow-xs">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-teal-700">
            Structured Summary & Action Items
          </h2>

          {rawNotes.trim() ? (
            <button
              type="button"
              disabled={saved || isSaving}
              onClick={() => void handleSave()}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-zinc-600 hover:bg-zinc-100 disabled:opacity-75"
            >
              {isSaving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-teal-600" />
              ) : (
                <BookmarkCheck
                  className={`h-3.5 w-3.5 ${saved ? 'text-teal-600' : 'text-zinc-400'}`}
                />
              )}
              {isSaving ? 'Saving…' : saved ? 'Saved' : 'Save'}
            </button>
          ) : null}
        </div>

        <textarea
          value={structuredNotes}
          onChange={(e) => {
            setStructuredNotes(e.target.value);
            setSaved(false);
          }}
          rows={6}
          placeholder="Click 'Structure & Clean Notes' to organize thoughts into Key Takeaways, Organized Notes, and Action Items."
          className="w-full resize-y rounded-xl border border-zinc-200 bg-[#FAF9F7] p-2.5 text-xs leading-relaxed text-zinc-900 placeholder:text-zinc-400 focus:border-teal-600 focus:bg-white focus:outline-none"
        />

        <div className="mt-3">
          <button
            type="button"
            disabled={!(structuredNotes || rawNotes).trim()}
            onClick={() => void handleCopy()}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-teal-600 px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-teal-700 disabled:opacity-40"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5" />
                Copied Notes
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                Copy Structured Notes
              </>
            )}
          </button>
        </div>
      </section>
    </div>
  );
}
