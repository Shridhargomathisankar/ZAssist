import { AlertCircle, Loader2, Mic, Square } from 'lucide-react';

export type WorkflowState =
  | 'idle'
  | 'recording'
  | 'transcribing'
  | 'refining'
  | 'success'
  | 'error';

interface RecorderBarProps {
  workflowState: WorkflowState;
  elapsedSeconds: number;
  statusMessage: string | null;
  errorMessage: string | null;
  micPermissionDenied: boolean;
  isDesktopApp?: boolean;
  onStartRecording: () => void;
  onStopRecording: () => void;
  onOpenMicPermissionTab: () => void;
}

function formatDuration(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function RecorderBar({
  workflowState,
  elapsedSeconds,
  statusMessage,
  errorMessage,
  micPermissionDenied,
  isDesktopApp = false,
  onStartRecording,
  onStopRecording,
  onOpenMicPermissionTab,
}: RecorderBarProps) {
  const isRecording = workflowState === 'recording';
  const isProcessing =
    workflowState === 'transcribing' || workflowState === 'refining';

  return (
    <section className="rounded-2xl border border-zinc-200/90 bg-white p-4 shadow-xs">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            {isRecording ? (
              <span className="inline-flex h-2.5 w-2.5 rounded-full bg-rose-500 animate-pulse" />
            ) : isProcessing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-teal-600" />
            ) : (
              <span className="inline-flex h-2 w-2 rounded-full bg-teal-600" />
            )}
            <span className="text-xs font-semibold tracking-wide uppercase text-zinc-700">
              {isRecording
                ? 'Recording'
                : workflowState === 'transcribing'
                  ? 'Transcribing audio'
                  : workflowState === 'refining'
                    ? 'Refining text'
                    : workflowState === 'success'
                      ? 'Ready'
                      : workflowState === 'error'
                        ? 'Action needed'
                        : 'Ready to record'}
            </span>
          </div>
          <p className="mt-1 text-xs text-zinc-500">
            {isRecording
              ? `Speaking… ${formatDuration(elapsedSeconds)}`
              : isProcessing
                ? statusMessage || 'Processing with Google Gemini…'
                : statusMessage || 'Tap the mic and speak naturally.'}
          </p>
        </div>

        <button
          type="button"
          disabled={isProcessing}
          onClick={isRecording ? onStopRecording : onStartRecording}
          className={`inline-flex shrink-0 items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/40 disabled:cursor-not-allowed disabled:opacity-50 ${
            isRecording
              ? 'bg-zinc-900 text-white hover:bg-zinc-800'
              : 'bg-teal-600 text-white hover:bg-teal-700'
          }`}
        >
          {isRecording ? (
            <>
              <Square className="h-3.5 w-3.5 fill-current" />
              Stop
            </>
          ) : (
            <>
              <Mic className="h-4 w-4" />
              Record
            </>
          )}
        </button>
      </div>

      {errorMessage ? (
        <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50/80 p-3 text-xs text-rose-800">
          <div className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
            <div className="min-w-0 flex-1">
              <p className="leading-relaxed">{errorMessage}</p>
              {micPermissionDenied ? (
                <button
                  type="button"
                  onClick={onOpenMicPermissionTab}
                  className="mt-2 inline-flex items-center rounded-lg border border-rose-300 bg-white px-2.5 py-1 text-xs font-medium text-rose-800 hover:bg-rose-100/60"
                >
                  {isDesktopApp
                    ? 'Open Windows Mic Settings'
                    : 'Open Microphone Permission Tab'}
                </button>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
