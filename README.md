# ZAssist — Chrome Voice Productivity Extension

ZAssist is a Manifest V3 Chrome side panel extension that records natural speech, transcribes it with Google Gemini, refines grammar and clarity, inserts text directly into supported webpage fields, and stores transcript history in Supabase PostgreSQL.

## Project Structure

```text
ZAssist/
├── apps/
│   ├── backend/                # Node.js + Express + Gemini + Supabase API
│   │   ├── src/
│   │   │   ├── app.ts          # Express app, CORS, timeouts, error middleware
│   │   │   ├── config.ts       # Environment loading and configuration
│   │   │   ├── errors.ts       # AppError and secret-safe error formatting
│   │   │   ├── index.ts        # HTTP server entrypoint
│   │   │   ├── routes/api.ts   # /api/health, /transcribe, /refine, /notes
│   │   │   └── services/
│   │   │       ├── gemini.ts   # Google Gemini (@google/genai) audio & text
│   │   │       └── supabase.ts # Supabase PostgreSQL note persistence
│   │   └── tests/api.test.ts   # Automated API validation & route tests
│   └── extension/              # WXT + React + TypeScript + Tailwind MV3 extension
│       ├── entrypoints/
│       │   ├── background.ts   # Opens Chrome Side Panel on extension icon click
│       │   ├── mic-permission/ # Unlisted tab helper if Chrome blocks side-panel mic prompt
│       │   └── sidepanel/      # Primary ZAssist Side Panel UI (reused by desktop)
│       ├── public/icon/        # Extension icons (16, 32, 48, 128)
│       └── wxt.config.ts       # Chrome MV3 manifest & permissions
│   └── desktop/                # Electron + electron-builder Windows desktop app
│       ├── build/              # Windows application icons (icon.ico, icon.png)
│       ├── electron-builder.yml# NSIS .exe installer configuration
│       ├── scripts/            # Electron launcher script
│       └── src/
│           ├── main/           # Electron main process, permissions, IPC
│           ├── preload/        # Secure contextBridge preload script
│           └── renderer/       # Reuses the existing React UI and API client
├── schema.sql                  # Supabase PostgreSQL table, index & RLS policies
├── supabase/
│   └── schema.sql              # Secondary copy of schema.sql
├── .env.example                # Backend environment template
├── .gitignore
└── package.json                # Workspace convenience scripts
```

## Prerequisites

- **Node.js** 20+ (verified on v24.13.0) and **npm**
- **Google Chrome** (Manifest V3 Side Panel support)
- A **Google Gemini API key** from [Google AI Studio](https://aistudio.google.com/)
- A **Supabase** project (free tier works) for transcript history

## 1. Set Up Supabase Database

1. Open your Supabase project dashboard.
2. Go to **SQL Editor** → **New query**.
3. Copy and run the SQL from [`supabase/schema.sql`](supabase/schema.sql).
4. From **Project Settings → API**, copy your **Project URL** (`SUPABASE_URL`) and **service_role** key (`SUPABASE_SERVICE_ROLE_KEY`).

> Keep `SUPABASE_SERVICE_ROLE_KEY` and `GEMINI_API_KEY` strictly in your backend `.env` file. Never place them in `apps/extension`.

## 2. Configure Environment Variables

Copy `.env.example` to `.env` in the repository root (or `apps/backend/.env`) and fill in your credentials:

```powershell
Copy-Item .env.example .env
```

Required variables:

- `GEMINI_API_KEY` — Your Google Gemini API key
- `GEMINI_MODEL` — Defaults to `gemini-3.8-flash` (supports multimodal audio input)
- `SUPABASE_URL` — Your Supabase project URL
- `SUPABASE_SERVICE_ROLE_KEY` — Your Supabase service-role secret key
- `PORT` — Defaults to `3001`
- `ALLOWED_ORIGINS` — Comma-separated allowed origins (plus `ALLOW_ALL_CHROME_EXTENSIONS=true` for local unpacked testing)

## 3. Install Dependencies

From the `ZAssist` root directory:

```powershell
npm --prefix apps/backend install
npm --prefix apps/extension install
npm --prefix apps/desktop install
```

## 4. Start the Backend

Development mode (with auto-reload):

```powershell
npm run dev:backend
```

Or build and run the compiled JavaScript server:

```powershell
npm run build:backend
npm run start:backend
```

Verify the backend health endpoint:

```powershell
Invoke-RestMethod http://localhost:3001/api/health
```

Expected response includes `"ok": true` along with `geminiConfigured` and `supabaseConfigured` flags.

## 5. Build and Load the Chrome Extension

Build the extension for Chrome MV3:

```powershell
npm run build:extension
```

Load it in Google Chrome:

1. Open `chrome://extensions` in Chrome.
2. Enable **Developer mode** (toggle in the top-right corner).
3. Click **Load unpacked**.
4. Select the generated folder:
   `ZAssist\apps\extension\.output\chrome-mv3`
5. Pin **ZAssist** to your Chrome toolbar and click its icon to open the side panel.

## 5b. Run and Package the Standalone Windows Desktop App (.exe)

The Electron desktop app is **100% self-contained and offline-capable** (no backend server, Python, Node, or internet required after building):

- **Offline Engine:** Bundles `whisper-cli.exe` + `ggml-base.en.bin` inside `resources/bin/`.
- **Floating Scribbly-Z Badge:** Bottom-right always-on-top, non-focus-stealing badge (`idle`, `listening` with live waveform, `locked` with elapsed timer, `processing`), plus 7-second Zero-Loss recovery toast and floating **Quick History** drawer. Single-click toggles recording; double-click focuses the dashboard.
- **Global `Alt + Z` Hotkeys:** Hold `Alt + Z` (`>= 300ms`) to dictate and auto-paste (`Ctrl+V`) into the active app; double-tap `Alt + Z` within `350ms` to lock hands-free recording (press `Alt + Z` once more to stop & auto-paste).
- **Notetaker & Think Mode:** Continuous session recording with 15-second live timestamped chunks, pause/resume, and one-click **Structure & Clean Notes**.
- **Offline Persistence:** Stores transcript history locally in `app.getPath('userData')/zassist-history.json`.

Commands:

1. Download/verify the offline Whisper binary and model (already present if `resources/bin/` exists):
   ```powershell
   npm --prefix apps/desktop run setup:whisper
   ```
2. Run the desktop app in development mode:
   ```powershell
   npm run dev:desktop
   ```
3. Build the standalone Windows `.exe` installer (bundling `resources/bin/` via `extraResources`):
   ```powershell
   npm --prefix apps/desktop run dist
   ```
4. The standalone Windows installer is generated at:
   `apps\desktop\release\ZAssist-Setup-0.1.0.exe`
   Double-click it on any Windows x64 machine to install and run ZAssist offline with zero terminal commands.

## 6. End-to-End Local Demo Workflow

1. Confirm the backend status pill in the top-right of the ZAssist side panel shows **Connected**.
2. Open any webpage with a text field (for example, a standard HTML `<input>`, `<textarea>`, or `contenteditable` box), and click inside the field.
3. Click **Record** in the side panel and allow microphone access if prompted.
   - *Tip:* If Chrome blocks the microphone prompt inside the side panel, click **Open Microphone Permission Tab** in the error banner, grant access there, and return to the side panel.
4. Click **Stop**. ZAssist uploads the audio to `/api/transcribe` and shows the **Original Transcript** verbatim.
5. Click **Refine** to clean up grammar and punctuation via `/api/refine` (and automatically save the entry to Supabase when configured).
6. Click **Insert into Page** to insert the text into the focused webpage field, or click **Copy Text** to copy it to your clipboard.
7. View or reload past entries under **Recent History**.

## API Endpoints

- `GET /api/health` — Backend health and Gemini/Supabase readiness flags
- `POST /api/transcribe` — Multipart `audio` upload → `{ transcript, language }`
- `POST /api/refine` — JSON `{ transcript }` → `{ originalTranscript, refinedTranscript }`
- `POST /api/notes` — JSON `{ originalTranscript, refinedTranscript?, language? }` → `201 { note }`
- `GET /api/notes?limit=20` — Lists recent saved notes from Supabase

## Verification Commands

```powershell
npm run typecheck
npm --prefix apps/backend run test
npm run build:backend
npm run build:extension
npm run build:desktop
npm run dist:desktop
```
