import { Check, Clock, Copy, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import type { TranscriptNote } from '../lib/api.ts';

interface HistoryListProps {
  notes: TranscriptNote[];
  loading: boolean;
  error: string | null;
  supabaseConfigured: boolean;
  onRefresh: () => void;
  onSelectNote: (note: TranscriptNote) => void;
  onCopyNote: (text: string) => Promise<void>;
}

function formatRelativeTime(isoDate: string): string {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function HistoryList({
  notes,
  loading,
  error,
  supabaseConfigured,
  onRefresh,
  onSelectNote,
  onCopyNote,
}: HistoryListProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handleCopy = async (note: TranscriptNote) => {
    const text = note.refinedTranscript || note.originalTranscript;
    await onCopyNote(text);
    setCopiedId(note.id);
    window.setTimeout(() => {
      setCopiedId((current) => (current === note.id ? null : current));
    }, 1500);
  };

  return (
    <section className="rounded-2xl border border-zinc-200/90 bg-white p-3.5 shadow-xs">
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Clock className="h-3.5 w-3.5 text-zinc-500" />
          <h2 className="text-xs font-semibold uppercase tracking-wide text-zinc-600">
            Recent History
          </h2>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-zinc-500 hover:bg-zinc-100 hover:text-zinc-800 disabled:opacity-50"
          title="Refresh transcript history"
        >
          <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {!supabaseConfigured ? (
        <p className="rounded-xl bg-[#F8F7F4] p-3 text-xs leading-relaxed text-zinc-500">
          Supabase history is not configured yet. Add `SUPABASE_URL` and
          `SUPABASE_SERVICE_ROLE_KEY` in `.env` to persist transcripts.
        </p>
      ) : error ? (
        <p className="rounded-xl bg-rose-50 p-3 text-xs text-rose-700">{error}</p>
      ) : notes.length === 0 ? (
        <p className="rounded-xl bg-[#F8F7F4] p-3 text-xs text-zinc-500">
          {loading ? 'Loading recent transcripts…' : 'No saved transcripts yet.'}
        </p>
      ) : (
        <ul className="max-h-60 space-y-2 overflow-y-auto pr-0.5">
          {notes.map((note) => {
            const preview = note.refinedTranscript || note.originalTranscript;
            return (
              <li
                key={note.id}
                className="group rounded-xl border border-zinc-200/80 bg-[#FAF9F7] p-2.5 transition-colors hover:border-teal-600/30 hover:bg-white"
              >
                <div className="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onSelectNote(note)}
                    className="min-w-0 flex-1 text-left"
                    title="Load into editor"
                  >
                    <p className="line-clamp-2 text-xs leading-relaxed text-zinc-800">
                      {preview}
                    </p>
                    <div className="mt-1.5 flex items-center gap-2 text-[11px] text-zinc-400">
                      <span>{formatRelativeTime(note.createdAt)}</span>
                      {note.language ? (
                        <span className="rounded bg-zinc-200/70 px-1 py-0.2 text-[10px] text-zinc-600">
                          {note.language}
                        </span>
                      ) : null}
                      {note.refinedTranscript ? (
                        <span className="text-teal-700">Refined</span>
                      ) : (
                        <span>Raw</span>
                      )}
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleCopy(note)}
                    className="shrink-0 rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
                    title="Copy note text"
                  >
                    {copiedId === note.id ? (
                      <Check className="h-3.5 w-3.5 text-teal-600" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
