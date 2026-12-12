-- ZAssist Transcript History Schema
-- Run this in your Supabase project's SQL Editor.

create extension if not exists pgcrypto;

create table if not exists public.transcript_notes (
  id uuid primary key default gen_random_uuid(),
  original_transcript text not null check (char_length(trim(original_transcript)) > 0),
  refined_transcript text,
  language text,
  created_at timestamptz not null default now()
);

create index if not exists transcript_notes_created_at_idx
  on public.transcript_notes (created_at desc);

-- Row Level Security: backend accesses this table using SUPABASE_SERVICE_ROLE_KEY,
-- which bypasses RLS safely on the server while keeping public anon access blocked.
alter table public.transcript_notes enable row level security;

revoke all on table public.transcript_notes from anon, authenticated;
grant usage on schema public to service_role;
grant all privileges on table public.transcript_notes to service_role;
