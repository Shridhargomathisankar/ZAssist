import type {
  ChimeKind,
  WidgetHistoryItem,
  WidgetInsertedPayload,
  WidgetStatePayload,
} from '../preload/widgetPreload';

declare global {
  interface Window {
    zassistWidget?: {
      toggleRecording: () => Promise<void>;
      openDashboard: () => Promise<void>;
      startNotetaker: () => Promise<void>;
      quitApp: () => Promise<void>;
      copyText: (text: string) => Promise<void>;
      getRecentHistory: () => Promise<WidgetHistoryItem[]>;
      resizeWindow: (width: number, height: number) => Promise<void>;
      onStateChange: (cb: (payload: WidgetStatePayload) => void) => () => void;
      onChime: (cb: (kind: ChimeKind) => void) => () => void;
      onInserted: (cb: (payload: WidgetInsertedPayload) => void) => () => void;
      onOpenMenu: (cb: () => void) => () => void;
      onHistoryUpdated: (cb: () => void) => () => void;
    };
  }
}

const stageEl = document.getElementById('stage');
const rootEl = document.getElementById('root');
const badgeBtn = document.getElementById('badge-btn');
const bars = Array.from(document.querySelectorAll<HTMLElement>('.bar'));

const liveCapsuleEl = document.getElementById('live-capsule');
const liveIndicatorEl = document.getElementById('live-indicator');
const liveLabelEl = document.getElementById('live-label');
const liveTimerEl = document.getElementById('live-timer');

const hoverPillEl = document.getElementById('hover-pill');
const hoverMenuBtn = document.getElementById('hover-menu-btn');
const hoverNotetakerBtn = document.getElementById('hover-notetaker-btn');

const insertedPillEl = document.getElementById('inserted-pill');

const floatingMenuEl = document.getElementById('floating-menu');
const historyListEl = document.getElementById('history-list');
const menuNotetakerBtn = document.getElementById('menu-notetaker-btn');
const menuDashboardBtn = document.getElementById('menu-dashboard-btn');
const menuQuitBtn = document.getElementById('menu-quit-btn');
const menuCloseBtn = document.getElementById('menu-close-btn');

const BAR_WEIGHTS = [0.65, 1.0, 0.85, 0.55];
const INSERTED_PILL_MS = 2_000;

let audioCtx: AudioContext | null = null;
let currentState: string = 'idle';
let clickTimer: number | null = null;
let hoverLeaveTimer: number | null = null;
let insertedTimer: number | null = null;
let menuOpen = false;
let insertedVisible = false;
let hoverVisible = false;
let lastRequestedSize = '76x76';

const COPY_SVG =
  '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';
const REFINE_SVG =
  '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m12 3-1.912 5.813a2 2 0 0 1-1.275 1.275L3 12l5.813 1.912a2 2 0 0 1 1.275 1.275L12 21l1.912-5.813a2 2 0 0 1 1.275-1.275L21 12l-5.813-1.912a2 2 0 0 1-1.275-1.275L12 3Z"/></svg>';
const CHECK_SVG =
  '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>';
const LOCK_CAPSULE_SVG =
  '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>';

function playChime(kind: ChimeKind): void {
  try {
    if (!audioCtx) {
      audioCtx = new AudioContext();
    }
    if (audioCtx.state === 'suspended') {
      void audioCtx.resume();
    }

    const now = audioCtx.currentTime;
    const scheduleTone = (
      freqStart: number,
      freqEnd: number,
      startOffset: number,
      durationSec: number,
      peakGain = 0.06,
    ) => {
      if (!audioCtx) return;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freqStart, now + startOffset);
      osc.frequency.exponentialRampToValueAtTime(
        freqEnd,
        now + startOffset + durationSec,
      );

      gain.gain.setValueAtTime(0.0001, now + startOffset);
      gain.gain.exponentialRampToValueAtTime(peakGain, now + startOffset + 0.012);
      gain.gain.exponentialRampToValueAtTime(
        0.0001,
        now + startOffset + durationSec,
      );

      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(now + startOffset);
      osc.stop(now + startOffset + durationSec + 0.01);
    };

    if (kind === 'start') {
      scheduleTone(440, 660, 0, 0.09);
    } else if (kind === 'lock') {
      scheduleTone(660, 880, 0, 0.055, 0.065);
      scheduleTone(660, 880, 0.06, 0.055, 0.07);
    } else if (kind === 'stop') {
      scheduleTone(580, 440, 0, 0.09);
    }
  } catch {
    // Non-fatal if audio output is unavailable
  }
}

function formatElapsed(totalSeconds = 0): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatTimeShort(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function syncWindowSize(): void {
  let targetW = 76;
  let targetH = 76;

  if (menuOpen) {
    targetW = 256;
    targetH = 430;
  } else if (
    currentState === 'listening' ||
    currentState === 'locked' ||
    currentState === 'processing' ||
    currentState === 'notetaker'
  ) {
    targetW = 168;
    targetH = 76;
  } else if (insertedVisible) {
    targetW = 186;
    targetH = 76;
  } else if (hoverVisible) {
    targetW = 248;
    targetH = 76;
  }

  const key = `${targetW}x${targetH}`;
  if (key !== lastRequestedSize) {
    lastRequestedSize = key;
    void window.zassistWidget?.resizeWindow(targetW, targetH);
  }
}

function hideHoverPill(): void {
  if (!hoverVisible) return;
  hoverVisible = false;
  hoverPillEl?.classList.remove('visible');
  syncWindowSize();
}

function showHoverPill(): void {
  if (menuOpen || insertedVisible || currentState !== 'idle') return;
  if (hoverLeaveTimer !== null) {
    window.clearTimeout(hoverLeaveTimer);
    hoverLeaveTimer = null;
  }
  if (!hoverVisible) {
    hoverVisible = true;
    hoverPillEl?.classList.add('visible');
    syncWindowSize();
  }
}

function hideInsertedPill(): void {
  if (insertedTimer !== null) {
    window.clearTimeout(insertedTimer);
    insertedTimer = null;
  }
  if (!insertedVisible) return;
  insertedVisible = false;
  insertedPillEl?.classList.remove('visible');
  syncWindowSize();
}

function showInsertedPill(): void {
  hideHoverPill();
  if (insertedTimer !== null) {
    window.clearTimeout(insertedTimer);
  }
  insertedVisible = true;
  insertedPillEl?.classList.add('visible');
  syncWindowSize();
  insertedTimer = window.setTimeout(() => {
    hideInsertedPill();
  }, INSERTED_PILL_MS);
}

async function renderQuickHistory(): Promise<void> {
  if (!historyListEl || !window.zassistWidget) return;
  const items = await window.zassistWidget.getRecentHistory();
  historyListEl.innerHTML = '';

  if (!items || items.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'history-empty';
    empty.textContent = 'No transcripts yet. Hold Alt+Z to dictate.';
    historyListEl.appendChild(empty);
    return;
  }

  for (const item of items.slice(0, 6)) {
    const rawText = item.originalTranscript;
    const refinedText = item.refinedTranscript || item.originalTranscript;

    const li = document.createElement('li');
    li.className = 'history-item';

    const body = document.createElement('div');
    body.className = 'history-body';

    const p = document.createElement('p');
    p.className = 'history-text';
    p.textContent = rawText;

    const meta = document.createElement('div');
    meta.className = 'history-time';
    meta.textContent = `${formatTimeShort(item.createdAt)} · ${
      item.source === 'notetaker' ? 'Notetaker' : 'Dictation'
    }`;

    body.appendChild(p);
    body.appendChild(meta);

    const actions = document.createElement('div');
    actions.className = 'history-actions';

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'icon-action-btn';
    copyBtn.title = 'Copy raw transcript';
    copyBtn.innerHTML = COPY_SVG;
    copyBtn.addEventListener('click', () => {
      void window.zassistWidget?.copyText(rawText).then(() => {
        copyBtn.innerHTML = CHECK_SVG;
        copyBtn.classList.add('done');
        window.setTimeout(() => {
          copyBtn.innerHTML = COPY_SVG;
          copyBtn.classList.remove('done');
        }, 1200);
      });
    });

    const refineBtn = document.createElement('button');
    refineBtn.type = 'button';
    refineBtn.className = 'icon-action-btn';
    refineBtn.title = 'Copy refined transcript';
    refineBtn.innerHTML = REFINE_SVG;
    refineBtn.addEventListener('click', () => {
      void window.zassistWidget?.copyText(refinedText).then(() => {
        refineBtn.innerHTML = CHECK_SVG;
        refineBtn.classList.add('done');
        window.setTimeout(() => {
          refineBtn.innerHTML = REFINE_SVG;
          refineBtn.classList.remove('done');
        }, 1200);
      });
    });

    actions.appendChild(copyBtn);
    actions.appendChild(refineBtn);

    li.appendChild(body);
    li.appendChild(actions);
    historyListEl.appendChild(li);
  }
}

function closeMenu(): void {
  if (!menuOpen) return;
  menuOpen = false;
  floatingMenuEl?.classList.remove('visible');
  syncWindowSize();
}

async function openMenu(): Promise<void> {
  hideHoverPill();
  hideInsertedPill();
  menuOpen = true;
  floatingMenuEl?.classList.add('visible');
  syncWindowSize();
  await renderQuickHistory();
}

function updateLiveCapsule(state: string, elapsedSeconds = 0): void {
  if (!liveCapsuleEl || !liveLabelEl || !liveTimerEl || !liveIndicatorEl) return;

  liveCapsuleEl.setAttribute('data-state', state);
  if (state === 'listening') {
    liveIndicatorEl.innerHTML = '<span class="live-dot"></span>';
    liveLabelEl.textContent = 'Hold';
    liveTimerEl.textContent = formatElapsed(elapsedSeconds);
    liveCapsuleEl.classList.add('visible');
  } else if (state === 'locked') {
    liveIndicatorEl.innerHTML = LOCK_CAPSULE_SVG;
    liveLabelEl.textContent = 'Locked';
    liveTimerEl.textContent = formatElapsed(elapsedSeconds);
    liveCapsuleEl.classList.add('visible');
  } else if (state === 'notetaker') {
    liveIndicatorEl.innerHTML = '<span class="live-dot red"></span>';
    liveLabelEl.textContent = 'Notetaker';
    liveTimerEl.textContent = formatElapsed(elapsedSeconds);
    liveCapsuleEl.classList.add('visible');
  } else if (state === 'processing') {
    liveIndicatorEl.innerHTML = '<span class="live-dot"></span>';
    liveLabelEl.textContent = 'Working';
    liveTimerEl.textContent = '...';
    liveCapsuleEl.classList.add('visible');
  } else {
    liveCapsuleEl.classList.remove('visible');
  }
}

function applyWaveform(level = 0, state: string): void {
  if (state !== 'listening' && state !== 'locked') {
    for (const bar of bars) {
      bar.style.height = '8px';
    }
    return;
  }

  const normalized = Math.min(Math.max(level, 0.04), 1);
  bars.forEach((bar, idx) => {
    const jitter = 0.82 + ((Date.now() / 120 + idx * 1.7) % 0.36);
    const height = Math.round(
      7 + normalized * 20 * (BAR_WEIGHTS[idx] ?? 0.7) * jitter,
    );
    bar.style.height = `${Math.min(26, Math.max(6, height))}px`;
  });
}

window.zassistWidget?.onStateChange((payload) => {
  currentState = payload.state;
  if (stageEl) {
    stageEl.setAttribute('data-state', payload.state);
  }
  if (payload.state !== 'idle') {
    hideHoverPill();
    hideInsertedPill();
  }
  updateLiveCapsule(payload.state, payload.elapsedSeconds ?? 0);
  syncWindowSize();
  applyWaveform(payload.level ?? 0, payload.state);
});

window.zassistWidget?.onChime((kind) => {
  playChime(kind);
});

window.zassistWidget?.onInserted(() => {
  showInsertedPill();
});

window.zassistWidget?.onOpenMenu(() => {
  if (menuOpen) {
    closeMenu();
  } else {
    void openMenu();
  }
});

window.zassistWidget?.onHistoryUpdated(() => {
  if (menuOpen) {
    void renderQuickHistory();
  }
});

badgeBtn?.addEventListener('click', () => {
  if (clickTimer !== null) {
    window.clearTimeout(clickTimer);
  }
  clickTimer = window.setTimeout(() => {
    clickTimer = null;
    if (currentState === 'notetaker') {
      void window.zassistWidget?.openDashboard();
      return;
    }
    void window.zassistWidget?.toggleRecording();
  }, 220);
});

badgeBtn?.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && currentState === 'locked') {
    event.preventDefault();
    void window.zassistWidget?.toggleRecording();
  }
});

badgeBtn?.addEventListener('dblclick', (event) => {
  event.preventDefault();
  if (clickTimer !== null) {
    window.clearTimeout(clickTimer);
    clickTimer = null;
  }
  void window.zassistWidget?.openDashboard();
});

badgeBtn?.addEventListener('contextmenu', (event) => {
  event.preventDefault();
  if (menuOpen) {
    closeMenu();
  } else {
    void openMenu();
  }
});

stageEl?.addEventListener('mouseenter', () => {
  showHoverPill();
});

rootEl?.addEventListener('mouseleave', () => {
  if (!hoverVisible) return;
  if (hoverLeaveTimer !== null) {
    window.clearTimeout(hoverLeaveTimer);
  }
  hoverLeaveTimer = window.setTimeout(() => {
    hoverLeaveTimer = null;
    hideHoverPill();
  }, 180);
});

hoverPillEl?.addEventListener('mouseenter', () => {
  if (hoverLeaveTimer !== null) {
    window.clearTimeout(hoverLeaveTimer);
    hoverLeaveTimer = null;
  }
});

hoverMenuBtn?.addEventListener('click', () => {
  void openMenu();
});

hoverNotetakerBtn?.addEventListener('click', () => {
  hideHoverPill();
  void window.zassistWidget?.startNotetaker();
});

menuCloseBtn?.addEventListener('click', () => {
  closeMenu();
});

menuNotetakerBtn?.addEventListener('click', () => {
  closeMenu();
  void window.zassistWidget?.startNotetaker();
});

menuDashboardBtn?.addEventListener('click', () => {
  closeMenu();
  void window.zassistWidget?.openDashboard();
});

menuQuitBtn?.addEventListener('click', () => {
  void window.zassistWidget?.quitApp();
});
