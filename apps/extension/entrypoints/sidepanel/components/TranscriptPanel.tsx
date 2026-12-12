import {
  ArrowDownToLine,
  BookmarkCheck,
  Check,
  Copy,
  Loader2,
  Sparkles,
} from 'lucide-react';
import type { WorkflowState } from './RecorderBar.tsx';

interface TranscriptPanelProps {
  originalTranscript: string;
  refinedTranscript: string;
  language: string | null;
  workflowState: WorkflowState;
  isSaved: boolean;
  isSaving: boolean;
  supabaseConfigured: boolean;
  canInsertIntoPage?: boolean;
  copiedTarget: 'final' | 'original' | null;
  insertFeedback: { ok: boolean; message: string } | null;
  onOriginalChange: (value: string) => void;
  onRefinedChange: (value: string) => void;
  onRefine: () => void;
  onCopy: (text: string, target: 'final' | 'original') => void;
  onInsert: (text: string) => void;
  onSaveNote: () => void;
}

export function TranscriptPanel({
  originalTranscript,
  refinedTranscript,
  language,
  workflowState,
  isSaved,
  isSaving,
  supabaseConfigured,
  canInsertIntoPage = true,
  copiedTarget,
  insertFeedback,
  onOriginalChange,
  onRefinedChange,
  onRefine,
  onCopy,
  onInsert,
  onSaveNote,
}: TranscriptPanelProps) {
  const isBusy =
    workflowState === 'recording' ||
    workflowState === 'transcribing' ||
    workflowState === 'refining';

  const hasOriginal = Boolean(originalTranscript.trim());
  const hasRefined = Boolean(refinedTranscript.trim());
  const finalOutput = hasRefined ? refinedTranscript : originalTranscript;

  return (
    <div className="space-y-3">
      {/* Original Transcript */}
      <section className="rounded-2xl border border-zinc-200/80 bg-[#F3F1EC] p-3.5">
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-zinc-600">
              Original Transcript
            </h2>
            {language ? (
              <span className="rounded-md bg-zinc-200/80 px-1.5 py-0.5 text-[11px] font-medium text-zinc-700">
                {language}
              </span>
            ) : null}
          </div>

          <div className="flex items-center gap-1.5">
            {hasOriginal ? (
              <button
                type="button"
                onClick={() => onCopy(originalTranscript, 'original')}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-zinc-600 hover:bg-zinc-200/70 hover:text-zinc-900"
                title="Copy original transcript"
              >
                {copiedTarget === 'original' ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-teal-600" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    Copy raw
                  </>
                )}
              </button>
            ) : null}

            <button
              type="button"
              disabled={!hasOriginal || isBusy}
              onClick={onRefine}
              className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-2.5 py-1 text-xs font-medium text-white transition-colors hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {workflowState === 'refining' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5 text-teal-400" />
              )}
              {workflowState === 'refining' ? 'Refining…' : 'Refine'}
            </button>
          </div>
        </div>

        <textarea
          value={originalTranscript}
          onChange={(e) => onOriginalChange(e.target.value)}
          disabled={isBusy}
          rows={3}
          placeholder="Your spoken words will appear here verbatim..."
          className="w-full resize-y rounded-xl border border-zinc-200/70 bg-white/70 p-2.5 text-sm leading-relaxed text-zinc-800 placeholder:text-zinc-400 focus:border-teal-600 focus:bg-white focus:outline-none disabled:opacity-70"
        />
      </section>

      {/* Refined Transcript */}
      <section
        className={`rounded-2xl border bg-white p-3.5 shadow-xs transition-colors ${
          hasRefined ? 'border-teal-600/30' : 'border-zinc-200/90'
        }`}
      >
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-teal-700">
              Refined Transcript
            </h2>
            {hasRefined ? (
              <span className="rounded-md bg-teal-50 px-1.5 py-0.5 text-[11px] font-medium text-teal-700">
                Polished
              </span>
            ) : null}
          </div>

          {supabaseConfigured && hasOriginal ? (
            <button
              type="button"
              disabled={isSaved || isSaving || isBusy}
              onClick={onSaveNote}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-zinc-600 hover:bg-zinc-100 disabled:cursor-default disabled:opacity-75"
            >
              {isSaving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-teal-600" />
              ) : (
                <BookmarkCheck
                  className={`h-3.5 w-3.5 ${isSaved ? 'text-teal-600' : 'text-zinc-400'}`}
                />
              )}
              {isSaving ? 'Saving…' : isSaved ? 'Saved' : 'Save'}
            </button>
          ) : null}
        </div>

        <textarea
          value={refinedTranscript}
          onChange={(e) => onRefinedChange(e.target.value)}
          disabled={isBusy}
          rows={4}
          placeholder="Click Refine to polish grammar, punctuation, and clarity—or copy/insert the original directly."
          className="w-full resize-y rounded-xl border border-zinc-200 bg-[#FAF9F7] p-2.5 text-sm leading-relaxed text-zinc-900 placeholder:text-zinc-400 focus:border-teal-600 focus:bg-white focus:outline-none disabled:opacity-70"
        />

        {/* Primary Output Actions */}
        <div className="mt-3 flex items-center gap-2">
          <button
            type="button"
            disabled={!finalOutput.trim() || isBusy}
            onClick={() => onCopy(finalOutput, 'final')}
            className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
              canInsertIntoPage
                ? 'border border-zinc-300 bg-white text-zinc-800 hover:bg-zinc-50'
                : 'bg-teal-600 text-white hover:bg-teal-700'
            }`}
          >
            {copiedTarget === 'final' ? (
              <>
                <Check
                  className={`h-3.5 w-3.5 ${
                    canInsertIntoPage ? 'text-teal-600' : 'text-white'
                  }`}
                />
                Copied
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                Copy Text
              </>
            )}
          </button>

          {canInsertIntoPage ? (
            <button
              type="button"
              disabled={!finalOutput.trim() || isBusy}
              onClick={() => onInsert(finalOutput)}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-teal-600 px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-teal-700 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ArrowDownToLine className="h-3.5 w-3.5" />
              Insert into Page
            </button>
          ) : null}
        </div>

        {insertFeedback ? (
          <p
            className={`mt-2.5 rounded-xl px-3 py-2 text-xs leading-relaxed ${
              insertFeedback.ok
                ? 'bg-teal-50 text-teal-800'
                : 'border border-amber-200 bg-amber-50 text-amber-900'
            }`}
          >
            {insertFeedback.message}
          </p>
        ) : null}
      </section>
    </div>
  );
}
