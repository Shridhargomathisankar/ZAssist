import fs from 'node:fs';
import path from 'node:path';
import {
  app,
  BrowserWindow,
  clipboard,
  ipcMain,
  Menu,
  nativeImage,
  screen,
  session,
  shell,
  Tray,
} from 'electron';
import { uIOhook, UiohookKey } from 'uiohook-napi';
import { listLocalNotes, saveLocalNote } from './localHistory';
import {
  type ActiveWindowContext,
  refineTranscriptOffline,
  structureNotesOffline,
} from './offlineRefiner';
import {
  isOfflineWhisperReady,
  resolveWhisperPaths,
  transcribeWavOffline,
} from './offlineWhisper';
import { WindowsBridge } from './windowsBridge';

type WidgetVisualState =
  | 'idle'
  | 'listening'
  | 'locked'
  | 'processing'
  | 'notetaker';
type ChimeKind = 'start' | 'lock' | 'stop';

const ALLOWED_PERMISSIONS = new Set([
  'media',
  'audioCapture',
  'clipboard-read',
  'clipboard-sanitized-write',
]);

const isDevMode = !app.isPackaged && process.argv.includes('--dev');
const isSmokeTest = process.argv.includes('--smoke-test');
const DEV_SERVER_URL = 'http://localhost:5173';
const HOLD_MIN_MS = 280;
const DOUBLE_TAP_WINDOW_MS = 500;
const WIDGET_BASE_W = 76;
const WIDGET_BASE_H = 76;
const WIDGET_ACTIVE_W = 168;
const WIDGET_ACTIVE_H = 76;
const WIDGET_EDGE_MARGIN = 18; // 76 + 18 = 94; 168 + 18 = 186

const windowsBridge = new WindowsBridge();

let mainWin: BrowserWindow | null = null;
let widgetWin: BrowserWindow | null = null;
let tray: Tray | null = null;
let hotkeysEnabled = false;
let isQuitting = false;
let currentWidgetSize = { width: WIDGET_BASE_W, height: WIDGET_BASE_H };

// Global Alt+Z state machine (independent booleans prevent missed keyup traps)
let altPressed = false;
let zPressed = false;
let holdSessionActive = false;
let firstZTapAt = 0;
let ignoreZ2RepeatUntil = 0;
let awaitingSecondZTimer: NodeJS.Timeout | null = null;

let lastActiveWindow: ActiveWindowContext = { title: '', processName: '' };
let recordingActive = false;
let recordingLocked = false;
let notetakerActive = false;
let processingActive = false;
let recordingStartedAt = 0;
let activeElapsedTimer: NodeJS.Timeout | null = null;

function resolveIconPath(): string | undefined {
  const candidates = [
    path.resolve(__dirname, '../../build/icon.png'),
    path.resolve(__dirname, '../../build/icon.ico'),
    path.resolve(process.resourcesPath, 'icon.png'),
    path.resolve(process.resourcesPath, 'icon.ico'),
  ];
  return candidates.find((candidate) => fs.existsSync(candidate));
}

function configurePermissions(): void {
  const defaultSession = session.defaultSession;

  defaultSession.setPermissionCheckHandler((_webContents, permission) => {
    return ALLOWED_PERMISSIONS.has(permission);
  });

  defaultSession.setPermissionRequestHandler(
    (_webContents, permission, callback) => {
      callback(ALLOWED_PERMISSIONS.has(permission));
    },
  );
}

function getElapsedSeconds(): number {
  if (!recordingStartedAt) return 0;
  return Math.max(0, Math.floor((Date.now() - recordingStartedAt) / 1000));
}

function sendWidgetState(state: WidgetVisualState, level = 0): void {
  if (widgetWin && !widgetWin.isDestroyed()) {
    widgetWin.webContents.send('zassist:widget-state', {
      state,
      level,
      elapsedSeconds:
        state === 'listening' || state === 'locked' || state === 'notetaker'
          ? getElapsedSeconds()
          : 0,
    });
  }
}

function playWidgetChime(kind: ChimeKind): void {
  if (widgetWin && !widgetWin.isDestroyed()) {
    widgetWin.webContents.send('zassist:widget-chime', kind);
  }
}

function stopElapsedTicker(): void {
  if (activeElapsedTimer) {
    clearInterval(activeElapsedTimer);
    activeElapsedTimer = null;
  }
}

function startElapsedTicker(): void {
  stopElapsedTicker();
  activeElapsedTimer = setInterval(() => {
    if (recordingActive) {
      sendWidgetState(recordingLocked ? 'locked' : 'listening', 0);
    } else if (notetakerActive) {
      sendWidgetState('notetaker', 0);
    } else {
      stopElapsedTicker();
    }
  }, 1000);
}

function sendRecorderCommand(command: {
  action: 'start' | 'stop' | 'cancel';
  mode: 'hold' | 'locked' | 'manual';
  autoPaste: boolean;
}): void {
  if (mainWin && !mainWin.isDestroyed()) {
    mainWin.webContents.send('zassist:recorder-command', command);
  }
}

function clearSecondZTimer(): void {
  if (awaitingSecondZTimer) {
    clearTimeout(awaitingSecondZTimer);
    awaitingSecondZTimer = null;
  }
}

function stopAndTranscribe(autoPaste: boolean): void {
  clearSecondZTimer();
  recordingActive = false;
  recordingLocked = false;
  holdSessionActive = false;
  zPressed = false;
  processingActive = true;
  stopElapsedTicker();
  playWidgetChime('stop');
  sendWidgetState('processing');
  sendRecorderCommand({
    action: 'stop',
    mode: autoPaste ? 'hold' : 'manual',
    autoPaste,
  });
}

function cancelShortTap(): void {
  clearSecondZTimer();
  recordingActive = false;
  recordingLocked = false;
  holdSessionActive = false;
  zPressed = false;
  processingActive = false;
  recordingStartedAt = 0;
  stopElapsedTicker();
  sendWidgetState('idle');
  sendRecorderCommand({
    action: 'cancel',
    mode: 'hold',
    autoPaste: false,
  });
}

function startRecordingSession(mode: 'hold' | 'locked' | 'manual'): void {
  recordingActive = true;
  recordingLocked = mode === 'locked';
  holdSessionActive = mode === 'hold';
  recordingStartedAt = Date.now();
  if (recordingLocked) {
    ignoreZ2RepeatUntil = Date.now() + 260;
  }
  void windowsBridge.getActiveWindowContext().then((ctx) => {
    lastActiveWindow = ctx;
  });
  startElapsedTicker();
  playWidgetChime(recordingLocked ? 'lock' : 'start');
  sendWidgetState(recordingLocked ? 'locked' : 'listening');
  sendRecorderCommand({
    action: 'start',
    mode,
    autoPaste: true,
  });
}

function isAltKeyCode(keycode: number): boolean {
  return keycode === UiohookKey.Alt || keycode === UiohookKey.AltRight;
}

/**
 * Exact Alt+Z Gesture State Machine:
 * - Mode A (Hold Alt+Z): Starts recording immediately; NEVER auto-locks regardless
 *   of hold duration. Releasing EITHER Z OR Alt stops and pastes verbatim text.
 * - Mode B (Hold Alt + Press Z twice within 500ms): Engages hands-free lock
 *   (recordingLocked = true), plays lock chime, expands badge to 168x76 with SVG lock + MM:SS.
 * - Mode C (Stop when locked): Pressing Z alone immediately stops and pastes.
 */
function setupGlobalAltZHotkey(): void {
  try {
    uIOhook.on('keydown', (event) => {
      // CRITICAL FIX: While locked, check Z (or Enter) at the very top before any guards
      if (recordingActive && recordingLocked) {
        if (
          event.keycode === UiohookKey.Z ||
          event.keycode === UiohookKey.Enter
        ) {
          if (Date.now() < ignoreZ2RepeatUntil) {
            return;
          }
          stopAndTranscribe(true);
          return;
        }
      }

      if (isAltKeyCode(event.keycode)) {
        altPressed = true;
        return;
      }

      if (event.keycode !== UiohookKey.Z) {
        return;
      }

      if (processingActive) {
        return;
      }

      if (zPressed) {
        return; // Ignore OS key auto-repeat while Z is held
      }

      const altHeld = altPressed || event.altKey;
      if (!altHeld) {
        return;
      }

      zPressed = true;

      // Mode B: Hold Alt + Press Z twice within 500ms -> engage hands-free lock
      if (awaitingSecondZTimer && Date.now() - firstZTapAt <= DOUBLE_TAP_WINDOW_MS) {
        clearSecondZTimer();
        recordingLocked = true;
        recordingActive = true;
        holdSessionActive = false;
        ignoreZ2RepeatUntil = Date.now() + 280;
        if (!recordingStartedAt) {
          recordingStartedAt = Date.now();
        }
        startElapsedTicker();
        playWidgetChime('lock');
        sendWidgetState('locked');
        return;
      }

      // Mode A: Push-to-Talk Hold starts immediately on Alt+Z
      if (!recordingActive) {
        firstZTapAt = Date.now();
        startRecordingSession('hold');
      }
    });

    uIOhook.on('keyup', (event) => {
      if (event.keycode === UiohookKey.Z) {
        zPressed = false;
        ignoreZ2RepeatUntil = 0;

        if (processingActive || recordingLocked || !recordingActive || !holdSessionActive) {
          return;
        }

        const heldMs = Date.now() - firstZTapAt;
        // Releasing Z after >=280ms (or if Alt is no longer held) stops immediately (never auto-locks)
        if (heldMs >= HOLD_MIN_MS || !altPressed) {
          stopAndTranscribe(true);
          return;
        }

        // Quick tap of Z while Alt stays held: allow up to 500ms for Z#2 to lock
        clearSecondZTimer();
        const remainingMs = Math.max(140, DOUBLE_TAP_WINDOW_MS - heldMs);
        awaitingSecondZTimer = setTimeout(() => {
          awaitingSecondZTimer = null;
          if (recordingActive && !recordingLocked && !zPressed) {
            cancelShortTap();
          }
        }, remainingMs);
        return;
      }

      if (isAltKeyCode(event.keycode)) {
        altPressed = false;
        // Prevent missed Z keyup after Windows menu-bar focus loss from wedging future presses
        if (!recordingLocked) {
          zPressed = false;
        }

        if (processingActive || recordingLocked || !recordingActive) {
          return;
        }

        if (awaitingSecondZTimer) {
          cancelShortTap();
          return;
        }

        // Releasing Alt in Push-to-Talk Hold mode immediately stops recording & pastes
        if (holdSessionActive) {
          stopAndTranscribe(true);
        }
      }
    });

    uIOhook.start();
    hotkeysEnabled = true;
  } catch (err) {
    hotkeysEnabled = false;
    console.warn('[ZAssist] Could not initialize uiohook-napi Alt+Z hotkey:', err);
  }
}

function positionWidgetAnchored(
  win: BrowserWindow,
  width: number,
  height: number,
): void {
  const safeW = Math.min(Math.max(Math.round(width), WIDGET_BASE_W), 380);
  const safeH = Math.min(Math.max(Math.round(height), WIDGET_BASE_H), 480);
  currentWidgetSize = { width: safeW, height: safeH };

  const { workArea } = screen.getPrimaryDisplay();
  const anchorRight = workArea.x + workArea.width - WIDGET_EDGE_MARGIN;
  const anchorBottom = workArea.y + workArea.height - WIDGET_EDGE_MARGIN;

  win.setBounds({
    x: Math.max(workArea.x, anchorRight - safeW),
    y: Math.max(workArea.y, anchorBottom - safeH),
    width: safeW,
    height: safeH,
  });
}

function createWidgetWindow(): BrowserWindow {
  const { workArea } = screen.getPrimaryDisplay();
  const x = Math.max(0, workArea.x + workArea.width - (WIDGET_BASE_W + WIDGET_EDGE_MARGIN));
  const y = Math.max(0, workArea.y + workArea.height - (WIDGET_BASE_H + WIDGET_EDGE_MARGIN));

  const win = new BrowserWindow({
    width: WIDGET_BASE_W,
    height: WIDGET_BASE_H,
    minWidth: WIDGET_BASE_W,
    minHeight: WIDGET_BASE_H,
    useContentSize: true,
    x,
    y,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    focusable: false,
    hasShadow: false,
    webPreferences: {
      preload: path.join(__dirname, '../preload/widgetPreload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  win.setSize(WIDGET_BASE_W, WIDGET_BASE_H);
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  if (isDevMode) {
    void win.loadURL(`${DEV_SERVER_URL}/widget.html`);
  } else {
    void win.loadFile(path.resolve(__dirname, '../../dist-renderer/widget.html'));
  }

  return win;
}

function showMainDashboard(
  targetTab?: 'dictation' | 'notetaker',
  startNotetakerNow = false,
): void {
  if (!mainWin || mainWin.isDestroyed()) return;
  if (mainWin.isMinimized()) {
    mainWin.restore();
  }
  mainWin.show();
  mainWin.focus();
  if (targetTab) {
    mainWin.webContents.send('zassist:switch-tab', targetTab);
  }
  if (startNotetakerNow) {
    mainWin.webContents.send('zassist:start-notetaker-now');
  }
}

function openWidgetMenu(): void {
  if (widgetWin && !widgetWin.isDestroyed()) {
    widgetWin.webContents.send('zassist:widget-open-menu');
  }
}

function notifyHistoryUpdated(): void {
  if (widgetWin && !widgetWin.isDestroyed()) {
    widgetWin.webContents.send('zassist:widget-history-updated');
  }
}

function createSystemTray(): void {
  if (tray) return;
  const iconPath = resolveIconPath();
  const icon = iconPath
    ? nativeImage.createFromPath(iconPath).resize({ width: 16, height: 16 })
    : nativeImage.createEmpty();

  tray = new Tray(icon);
  tray.setToolTip('ZAssist — Hold Alt+Z to dictate');

  const trayMenu = Menu.buildFromTemplate([
    {
      label: 'Open ZAssist',
      click: () => showMainDashboard('dictation'),
    },
    {
      label: 'Quick History',
      click: () => openWidgetMenu(),
    },
    {
      label: 'Start Notetaker',
      click: () => showMainDashboard('notetaker', true),
    },
    { type: 'separator' },
    {
      label: 'Quit ZAssist',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);

  tray.setContextMenu(trayMenu);
  tray.on('click', () => showMainDashboard('dictation'));
  tray.on('double-click', () => showMainDashboard('dictation'));
}

function registerIpcHandlers(): void {
  ipcMain.handle('zassist:copy-text', (_event, text: unknown) => {
    if (typeof text !== 'string') {
      throw new Error('Clipboard text must be a string.');
    }
    clipboard.writeText(text);
  });

  ipcMain.handle('zassist:open-mic-settings', async () => {
    if (process.platform === 'win32') {
      await shell.openExternal('ms-settings:privacy-microphone');
    }
  });

  ipcMain.handle('zassist:get-status', () => {
    const { modelPath } = resolveWhisperPaths();
    return {
      offlineWhisperReady: isOfflineWhisperReady(),
      modelName: path.basename(modelPath, '.bin'),
      hotkeysEnabled,
    };
  });

  ipcMain.handle(
    'zassist:transcribe-offline-wav',
    async (_event, wavBytes: unknown) => {
      if (!(wavBytes instanceof Uint8Array) && !Buffer.isBuffer(wavBytes)) {
        throw new Error('Invalid WAV audio payload.');
      }
      const transcript = await transcribeWavOffline(Buffer.from(wavBytes));
      return { transcript, language: 'en' };
    },
  );

  ipcMain.handle(
    'zassist:refine-offline',
    async (_event, transcript: unknown, useActiveContext: unknown) => {
      if (typeof transcript !== 'string' || !transcript.trim()) {
        throw new Error('Transcript cannot be empty.');
      }
      const ctx =
        useActiveContext === false
          ? null
          : lastActiveWindow.title || lastActiveWindow.processName
            ? lastActiveWindow
            : await windowsBridge.getActiveWindowContext();
      const result = refineTranscriptOffline(transcript, ctx);
      return {
        refinedTranscript: result.refinedText,
        contextMode: result.contextMode,
      };
    },
  );

  ipcMain.handle(
    'zassist:complete-dictation',
    async (
      _event,
      payload: { wavBytes: Uint8Array; autoPaste?: boolean },
    ) => {
      if (
        !payload ||
        (!(payload.wavBytes instanceof Uint8Array) &&
          !Buffer.isBuffer(payload.wavBytes))
      ) {
        throw new Error('Invalid WAV audio payload.');
      }

      const originalText = (
        await transcribeWavOffline(Buffer.from(payload.wavBytes))
      ).trim();

      if (!originalText) {
        throw new Error(
          'No clear speech detected in the recording. Check your microphone input and try speaking again.',
        );
      }

      const ctx =
        lastActiveWindow.title || lastActiveWindow.processName
          ? lastActiveWindow
          : await windowsBridge.getActiveWindowContext();

      const refined = refineTranscriptOffline(originalText, ctx);
      const refinedText = refined.refinedText;

      const note = saveLocalNote({
        originalTranscript: originalText,
        refinedTranscript: refinedText,
        language: 'en',
        source: 'dictation',
      });
      notifyHistoryUpdated();

      clipboard.writeText(originalText);
      if (payload.autoPaste) {
        await new Promise((r) => setTimeout(r, 45));
        await windowsBridge.simulateCtrlV();
      }

      if (payload.autoPaste && widgetWin && !widgetWin.isDestroyed()) {
        widgetWin.webContents.send('zassist:widget-inserted', {
          text: originalText,
        });
      }

      return {
        originalTranscript: originalText,
        refinedTranscript: refinedText,
        language: 'en',
        contextMode: refined.contextMode,
        note,
      };
    },
  );

  ipcMain.handle(
    'zassist:structure-notes-offline',
    (_event, rawNotes: unknown) => {
      if (typeof rawNotes !== 'string' || !rawNotes.trim()) {
        throw new Error('Please record or enter some notes first.');
      }
      return { structuredNotes: structureNotesOffline(rawNotes) };
    },
  );

  ipcMain.handle('zassist:auto-paste', async (_event, text: unknown) => {
    if (typeof text !== 'string' || !text.trim()) {
      return;
    }
    clipboard.writeText(text);
    await new Promise((r) => setTimeout(r, 45));
    await windowsBridge.simulateCtrlV();
  });

  ipcMain.handle('zassist:list-local-notes', (_event, limit: unknown) => {
    const num = typeof limit === 'number' && Number.isFinite(limit) ? limit : 20;
    return listLocalNotes(num);
  });

  ipcMain.handle(
    'zassist:save-local-note',
    (
      _event,
      input: {
        originalTranscript: string;
        refinedTranscript?: string | null;
        language?: string | null;
        source?: 'dictation' | 'notetaker';
      },
    ) => {
      const saved = saveLocalNote(input);
      notifyHistoryUpdated();
      return saved;
    },
  );

  ipcMain.on(
    'zassist:set-widget-state',
    (_event, payload: { state?: WidgetVisualState; level?: number }) => {
      const nextState = payload?.state ?? 'idle';
      if (nextState === 'idle') {
        recordingActive = false;
        recordingLocked = false;
        notetakerActive = false;
        holdSessionActive = false;
        zPressed = false;
        processingActive = false;
        recordingStartedAt = 0;
        stopElapsedTicker();
      } else if (nextState === 'listening') {
        recordingActive = true;
        if (!recordingStartedAt) recordingStartedAt = Date.now();
        startElapsedTicker();
      } else if (nextState === 'locked') {
        recordingActive = true;
        recordingLocked = true;
        holdSessionActive = false;
        if (!recordingStartedAt) recordingStartedAt = Date.now();
        startElapsedTicker();
      } else if (nextState === 'notetaker') {
        notetakerActive = true;
        if (!recordingStartedAt) recordingStartedAt = Date.now();
        startElapsedTicker();
      } else if (nextState === 'processing') {
        processingActive = true;
        stopElapsedTicker();
      }
      sendWidgetState(nextState, payload?.level ?? 0);
    },
  );

  ipcMain.on('zassist:recorder-stopped', () => {
    recordingActive = false;
    recordingLocked = false;
    holdSessionActive = false;
    zPressed = false;
    processingActive = false;
    recordingStartedAt = 0;
    stopElapsedTicker();
    sendWidgetState('idle');
  });

  ipcMain.handle('zassist:widget-toggle-recording', () => {
    if (processingActive) return;
    clearSecondZTimer();
    if (recordingActive) {
      stopAndTranscribe(true);
    } else {
      startRecordingSession('locked');
    }
  });

  ipcMain.handle('zassist:widget-open-dashboard', () => {
    showMainDashboard('dictation');
  });

  ipcMain.handle('zassist:widget-start-notetaker', () => {
    showMainDashboard('notetaker', true);
  });

  ipcMain.handle('zassist:widget-get-recent', () => {
    return listLocalNotes(6);
  });

  ipcMain.handle(
    'zassist:widget-resize',
    (_event, size: { width?: number; height?: number }) => {
      if (!widgetWin || widgetWin.isDestroyed()) return;
      positionWidgetAnchored(
        widgetWin,
        size?.width ?? WIDGET_BASE_W,
        size?.height ?? WIDGET_BASE_H,
      );
    },
  );

  ipcMain.handle('zassist:widget-quit', () => {
    isQuitting = true;
    app.quit();
  });
}

function createMainWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 500,
    height: 780,
    minWidth: 420,
    minHeight: 640,
    title: 'ZAssist',
    backgroundColor: '#F8F7F4',
    autoHideMenuBar: true,
    icon: resolveIconPath(),
    webPreferences: {
      preload: path.join(__dirname, '../preload/preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, targetUrl) => {
    const allowedPrefix = isDevMode ? DEV_SERVER_URL : 'file://';
    if (!targetUrl.startsWith(allowedPrefix)) {
      event.preventDefault();
    }
  });

  win.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault();
      win.hide();
    }
  });

  win.on('closed', () => {
    mainWin = null;
  });

  if (isDevMode) {
    void win.loadURL(DEV_SERVER_URL);
  } else {
    const rendererIndex = path.resolve(__dirname, '../../dist-renderer/index.html');
    void win.loadFile(rendererIndex);
  }

  if (isSmokeTest) {
    win.webContents.once('did-finish-load', async () => {
      try {
        await new Promise((r) => setTimeout(r, 900));
        const info = await win.webContents.executeJavaScript(`({
          hasBridge: Boolean(window.zassistDesktop && window.zassistDesktop.isDesktop),
          title: document.title,
          hasHeading: document.body.innerText.includes('ZAssist'),
          hasAltZHint: document.body.innerText.includes('Alt + Z'),
          hasDictationTab: document.body.innerText.includes('Dictation'),
          hasNotetakerTab: document.body.innerText.includes('Notetaker'),
          hasRecordBtn: document.body.innerText.includes('Record')
        })`);
        const widgetSize =
          widgetWin && !widgetWin.isDestroyed() ? widgetWin.getSize() : [0, 0];
        const widgetReady = Boolean(
          widgetWin &&
            !widgetWin.isDestroyed() &&
            widgetSize[0] >= 74 &&
            widgetSize[0] <= 84 &&
            widgetSize[1] >= 74 &&
            widgetSize[1] <= 84,
        );
        console.log(
          'ELECTRON_SMOKE_RESULT:',
          JSON.stringify({
            ...info,
            widgetReady,
            widgetSize,
            whisperReady: isOfflineWhisperReady(),
            hotkeysEnabled,
            hasTray: Boolean(tray),
            activeWidthSpec: WIDGET_ACTIVE_W,
            activeHeightSpec: WIDGET_ACTIVE_H,
          }),
        );
        const passed =
          info.hasBridge &&
          info.hasHeading &&
          info.hasAltZHint &&
          info.hasDictationTab &&
          info.hasNotetakerTab &&
          info.hasRecordBtn &&
          widgetReady &&
          isOfflineWhisperReady() &&
          Boolean(tray);
        app.exit(passed ? 0 : 1);
      } catch (err) {
        console.error('ELECTRON_SMOKE_ERROR:', err);
        app.exit(1);
      }
    });
  }

  return win;
}

const gotInstanceLock = isSmokeTest ? true : app.requestSingleInstanceLock();

if (!gotInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    showMainDashboard('dictation');
  });

  app.whenReady().then(() => {
    app.setAppUserModelId('com.zassist.desktop');

    if (app.isPackaged && !isSmokeTest) {
      app.setLoginItemSettings({
        openAtLogin: true,
      });
    }

    configurePermissions();
    registerIpcHandlers();

    mainWin = createMainWindow();
    widgetWin = createWidgetWindow();
    createSystemTray();
    setupGlobalAltZHotkey();

    screen.on('display-metrics-changed', () => {
      if (widgetWin && !widgetWin.isDestroyed()) {
        positionWidgetAnchored(
          widgetWin,
          currentWidgetSize.width,
          currentWidgetSize.height,
        );
      }
    });

    app.on('activate', () => {
      if (!mainWin || mainWin.isDestroyed()) {
        mainWin = createMainWindow();
      } else {
        showMainDashboard();
      }
    });
  });
}

app.on('before-quit', () => {
  isQuitting = true;
  clearSecondZTimer();
  stopElapsedTicker();
  try {
    uIOhook.stop();
  } catch {
    // Ignore if hook was not started
  }
  if (widgetWin && !widgetWin.isDestroyed()) {
    widgetWin.destroy();
    widgetWin = null;
  }
  if (tray) {
    tray.destroy();
    tray = null;
  }
  windowsBridge.dispose();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
