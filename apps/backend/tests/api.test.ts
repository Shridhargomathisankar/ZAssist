import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import { createApp } from '../src/app.js';
import { AppError, toSafeErrorMessage } from '../src/errors.js';
import type { ApiDependencies } from '../src/routes/api.js';
import { normalizeAudioMimeType } from '../src/services/gemini.js';

function createStubDeps(overrides: Partial<ApiDependencies> = {}): ApiDependencies {
  return {
    transcribeAudio: async () => ({
      transcript: 'hello this is a voice note',
      language: 'en',
    }),
    refineTranscript: async () => 'Hello, this is a voice note.',
    saveTranscriptNote: async (input) => ({
      id: '11111111-1111-4111-8111-111111111111',
      originalTranscript: input.originalTranscript,
      refinedTranscript: input.refinedTranscript ?? null,
      language: input.language ?? null,
      createdAt: '2026-12-09T10:00:00.000Z',
    }),
    listTranscriptNotes: async () => [
      {
        id: '11111111-1111-4111-8111-111111111111',
        originalTranscript: 'hello this is a voice note',
        refinedTranscript: 'Hello, this is a voice note.',
        language: 'en',
        createdAt: '2026-12-09T10:00:00.000Z',
      },
    ],
    isGeminiConfigured: () => true,
    isSupabaseConfigured: () => true,
    ...overrides,
  };
}

async function withTestServer(
  deps: ApiDependencies,
  run: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const app = createApp(deps);
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  try {
    const addr = server.address() as AddressInfo;
    await run(`http://127.0.0.1:${addr.port}`);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
}

test('GET /api/health returns status and capability flags', async () => {
  await withTestServer(createStubDeps(), async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    const data = (await res.json()) as Record<string, unknown>;
    assert.equal(data.ok, true);
    assert.equal(data.service, 'zassist-backend');
    assert.equal(data.geminiConfigured, true);
    assert.equal(data.supabaseConfigured, true);
  });
});

test('POST /api/transcribe validates missing file and unsupported MIME type', async () => {
  await withTestServer(createStubDeps(), async (baseUrl) => {
    const missingRes = await fetch(`${baseUrl}/api/transcribe`, {
      method: 'POST',
    });
    assert.equal(missingRes.status, 400);

    const badForm = new FormData();
    badForm.append(
      'audio',
      new Blob([new Uint8Array(256)], { type: 'text/plain' }),
      'bad.txt',
    );
    const badMimeRes = await fetch(`${baseUrl}/api/transcribe`, {
      method: 'POST',
      body: badForm,
    });
    assert.equal(badMimeRes.status, 400);
  });
});

test('POST /api/transcribe accepts valid audio/webm and returns transcript', async () => {
  await withTestServer(createStubDeps(), async (baseUrl) => {
    const form = new FormData();
    form.append(
      'audio',
      new Blob([new Uint8Array(1024).fill(1)], { type: 'audio/webm;codecs=opus' }),
      'recording.webm',
    );
    const res = await fetch(`${baseUrl}/api/transcribe`, {
      method: 'POST',
      body: form,
    });
    assert.equal(res.status, 200);
    const data = (await res.json()) as { transcript: string; language: string };
    assert.equal(data.transcript, 'hello this is a voice note');
    assert.equal(data.language, 'en');
  });
});

test('POST /api/refine validates empty transcript and returns refined text', async () => {
  await withTestServer(createStubDeps(), async (baseUrl) => {
    const emptyRes = await fetch(`${baseUrl}/api/refine`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ transcript: '   ' }),
    });
    assert.equal(emptyRes.status, 400);

    const okRes = await fetch(`${baseUrl}/api/refine`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ transcript: 'hello this is a voice note' }),
    });
    assert.equal(okRes.status, 200);
    const data = (await okRes.json()) as {
      originalTranscript: string;
      refinedTranscript: string;
    };
    assert.equal(data.refinedTranscript, 'Hello, this is a voice note.');
  });
});

test('POST /api/notes and GET /api/notes persist and list notes', async () => {
  await withTestServer(createStubDeps(), async (baseUrl) => {
    const badRes = await fetch(`${baseUrl}/api/notes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ originalTranscript: '' }),
    });
    assert.equal(badRes.status, 400);

    const createRes = await fetch(`${baseUrl}/api/notes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        originalTranscript: 'hello this is a voice note',
        refinedTranscript: 'Hello, this is a voice note.',
        language: 'en',
      }),
    });
    assert.equal(createRes.status, 201);

    const listRes = await fetch(`${baseUrl}/api/notes?limit=10`);
    assert.equal(listRes.status, 200);
    const listData = (await listRes.json()) as { notes: unknown[] };
    assert.equal(listData.notes.length, 1);
  });
});

test('CORS blocks untrusted web origins and allows chrome-extension origins', async () => {
  await withTestServer(createStubDeps(), async (baseUrl) => {
    const blockedRes = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'https://evil.example.com' },
    });
    assert.equal(blockedRes.status, 403);

    const extRes = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'chrome-extension://abcdefghijklmnop' },
    });
    assert.equal(extRes.status, 200);
  });
});

test('Error sanitization strips API keys and normalizes MIME aliases', () => {
  const sanitized = toSafeErrorMessage(
    new Error('Upstream failed for key AIzaSyFakeExampleKeyValue1234567890'),
    'fallback',
  );
  assert.ok(!sanitized.includes('AIzaSy'));
  assert.ok(sanitized.includes('[REDACTED_KEY]'));
  assert.equal(normalizeAudioMimeType('audio/webm;codecs=opus'), 'audio/webm');
  assert.equal(new AppError('bad', 422).statusCode, 422);
});
