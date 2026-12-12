import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';

export interface LocalTranscriptNote {
  id: string;
  originalTranscript: string;
  refinedTranscript: string | null;
  language: string | null;
  createdAt: string;
  source?: 'dictation' | 'notetaker';
}

const MAX_STORED_NOTES = 200;

function getHistoryFilePath(): string {
  return path.join(app.getPath('userData'), 'zassist-history.json');
}

function readAllNotes(): LocalTranscriptNote[] {
  const filePath = getHistoryFilePath();
  if (!fs.existsSync(filePath)) {
    return [];
  }
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as LocalTranscriptNote[]) : [];
  } catch {
    return [];
  }
}

function writeAllNotes(notes: LocalTranscriptNote[]): void {
  const filePath = getHistoryFilePath();
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(notes, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

export function listLocalNotes(limit = 20): LocalTranscriptNote[] {
  const safeLimit = Math.min(Math.max(Math.floor(limit), 1), 100);
  return readAllNotes().slice(0, safeLimit);
}

export function saveLocalNote(input: {
  originalTranscript: string;
  refinedTranscript?: string | null;
  language?: string | null;
  source?: 'dictation' | 'notetaker';
}): LocalTranscriptNote {
  const original = input.originalTranscript.trim();
  if (!original) {
    throw new Error('Cannot save an empty transcript.');
  }

  const note: LocalTranscriptNote = {
    id: crypto.randomUUID(),
    originalTranscript: original,
    refinedTranscript: input.refinedTranscript?.trim() || null,
    language: input.language?.trim() || 'en',
    createdAt: new Date().toISOString(),
    source: input.source ?? 'dictation',
  };

  const existing = readAllNotes();
  const updated = [note, ...existing].slice(0, MAX_STORED_NOTES);
  writeAllNotes(updated);
  return note;
}
