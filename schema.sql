-- ZAssist Transcript History Schema
-- Execute this script in your Supabase project's SQL Editor.
-- Matches backend queries in apps/backend/src/services/supabase.ts

create extension if not exists pgcrypto;

create table if not exists public.transcript_notes (
  id uuid primary key default gen_random_uuid(),
  original_transcript text not null check (char_length(trim(original_transcript)) > 0),
  refined_transcript text,
  language text,
  created_at timestamptz not null default now()
);

-- Index for recent transcript history retrieval (ORDER BY created_at DESC LIMIT ...)
create index if not exists transcript_notes_created_at_idx
  on public.transcript_notes (created_at desc);

-- Enable Row Level Security (RLS)
alter table public.transcript_notes enable row level security;

-- Lock down direct public/anon table access; only the backend service_role key
-- is permitted to read and insert transcript notes.
revoke all on table public.transcript_notes from anon, authenticated;
grant usage on schema public to service_role;
grant all privileges on table public.transcript_notes to service_role;

drop policy if exists "Allow service_role full access to transcript_notes"
  on public.transcript_notes;

create policy "Allow service_role full access to transcript_notes"
  on public.transcript_notes
  for all
  to service_role
  using (true)
  with check (true);
