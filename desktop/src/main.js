/**
 * RonnAge for macOS and Windows: one window over the live game (docs/adr/0054-desktop-shell.md,
 * docs/modules/desktop.md). No preload, no IPC, no Node.js in any page.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  BrowserWindow,
  Menu,
  app,
  clipboard,
  dialog,
  nativeTheme,
  net,
  powerMonitor,
  protocol,
  screen,
  session as sessions,
  shell,
} from 'electron';
import texts from './cs.json' with { type: 'json' };
import { GameConnection, httpFailure, isExpectedAbort, networkFailure } from './connection.js';
import { EventLog, diagnosticText } from './diagnostics.js';
import { guardContents, guardRequests, guardSession } from './guard.js';
import { editMenuTemplate, menuTemplate } from './menu.js';
import {
  NO_PAGE,
  PROBE_SCRIPT,
  PROBE_WORLD_ID,
  WAKE_KEY,
  readPageState,
  shouldWakeSound,
} from './page-probe.js';
import { forbiddenArguments, isGameUrl, resolveGameOrigin } from './rules.js';
import { SHELL_PRIVILEGES, shellPageUrl, shellResponse } from './shell-pages.js';
import { readStateFile, restoreWindowState, writeStateFile } from './window-state.js';

const BACKGROUND = '#0d1013';
const PARTITION = 'persist:ronnage';
const CHECK_TIMEOUT_MS = 10_000;
const PROBE_INTERVAL_MS = 1_000;
const SAVE_DELAY_MS = 500;
const COOKIE_FLUSH_DELAY_MS = 200;
/** How long after "the computer shuts down" the window closes without a question. */
const SYSTEM_END_MS = 30_000;
/** Windows, the very first start: time to read where the menu is. */
const FIRST_START_MS = 3_000;

/**
 * Baked into the package (`ronnage.channel`, `config/base.js`). Not `app.isPackaged`: that one only
 * looks at the name of the executable, which anybody can change.
 */
const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const development = manifest.ronnage?.channel === 'development';
if (development) {
  // Never the login and settings of the installed app.
  const profile = process.env.RONNAGE_DESKTOP_PROFILE;
  app.setPath('userData', profile || join(app.getPath('appData'), 'RonnAge Dev'));
} else {
  // Chromium would write the keys of every encrypted connection into this file.
  delete process.env.SSLKEYLOGFILE;
}

const forbidden = development ? [] : forbiddenArguments(process.argv.slice(1), process.platform);
if (forbidden.length > 0) {
  process.stderr.write(`RonnAge: unsupported arguments: ${forbidden.join(' ')}\n`);
  app.exit(2);
} else if (!app.requestSingleInstanceLock()) {
  app.exit(0);
} else {
  start();
}

function start() {
  const gameOrigin = resolveGameOrigin({ development, env: process.env });
  const showInactive = development && process.env.RONNAGE_DESKTOP_INACTIVE === '1';
  const log = new EventLog();
  const stateFile = join(app.getPath('userData'), 'window-state.json');
  const startedAt = process.getCreationTime() ?? Date.now();
  /** @type {{ window?: number, game?: number }} milliseconds from the start of the process */
  const timing = {};

  /** @type {BrowserWindow | null} */
  let window = null;
  let page = NO_PAGE;
  let wakes = 0;
  /** The page itself asked for the full screen (the setting of the game). */
  let pageFullScreen = false;
  let leaveConfirmed = false;
  let systemEndsAt = Number.NEGATIVE_INFINITY;
  let shownPages = 0;
  let asking = false;

  app.enableSandbox();
  // The same id as the shortcut of the installer, so the taskbar shows one icon.
  if (process.platform === 'win32') app.setAppUserModelId('cz.elvisek.ronnage');
  // Native dialogs and form controls in the language of the game, whatever the system uses.
  app.commandLine.appendSwitch('lang', 'cs');
  protocol.registerSchemesAsPrivileged([SHELL_PRIVILEGES]);

  const session = () => sessions.fromPartition(PARTITION);

  const connection = new GameConnection({
    async check() {
      try {
        const response = await session().fetch(`${gameOrigin}/`, {
          cache: 'no-store',
          credentials: 'omit',
          redirect: 'error',
          signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
        });
        await response.body?.cancel();
        return httpFailure(response.status);
      } catch (error) {
        if (error instanceof Error && error.name === 'TimeoutError') {
          return { reason: 'server', code: 'ERR_TIMED_OUT' };
        }
        return networkFailure(String(error), net.isOnline());
      }
    },
    openGame() {
      void window?.loadURL(`${gameOrigin}/`).catch(() => {}); // `did-fail-load` reports it
    },
    showFailure(failure) {
      log.add(`${failure.reason} ${failure.code}`);
      page = NO_PAGE;
      showPage(failure);
    },
    schedule(callback, delayMs) {
      const timer = setTimeout(callback, delayMs);
      return () => clearTimeout(timer);
    },
    now: () => performance.now(),
    random: Math.random,
  });

  /** @param {{ reason: string, code?: string }} content */
  function showPage(content) {
    void window?.loadURL(shellPageUrl(content, process.platform, ++shownPages)).catch(() => {});
  }

  guardContents({
    gameOrigin,
    onRetry: () => void connection.tryNow({ asked: true }),
    onBlocked: (code) => connection.openFailed({ reason: 'server', code }),
  });

  app.on('second-instance', () => {
    if (!window) return;
    if (window.isMinimized()) window.restore();
    window.focus();
  });
  app.on('window-all-closed', () => app.quit());
  app.on('child-process-gone', (_event, details) => {
    if (details.reason !== 'clean-exit') log.add(`${details.type} ${details.reason}`);
  });

  void app.whenReady().then(() => {
    nativeTheme.themeSource = 'dark'; // title bar and dialogs next to a dark game
    prepareSession();
    Menu.setApplicationMenu(buildMenu());
    app.setAboutPanelOptions({ applicationName: 'RonnAge', applicationVersion: app.getVersion() });
    powerMonitor.on('shutdown', systemEnds);
    powerMonitor.on('resume', () => {
      if (connection.state === 'failed') void connection.tryNow();
    });
    openWindow();
  });

  /** Shutdown or logout. Another app may still stop it, so this does not hold for ever. */
  function systemEnds() {
    systemEndsAt = performance.now();
  }

  function prepareSession() {
    const current = session();
    current.protocol.handle(SHELL_PRIVILEGES.scheme, (request) => shellResponse(request.url));
    guardSession(current, gameOrigin);
    guardRequests(current, {
      gameOrigin,
      onGameStatus(status) {
        const failure = httpFailure(status);
        if (failure) connection.openFailed(failure);
        return failure === null;
      },
      onScriptError(code) {
        // The page came, its program did not: without this the window would stay dark.
        if (page.started) return;
        connection.openFailed(httpOrNetworkFailure(code));
      },
    });
    // The login cookie is replaced on every use. Write it at once, a crash must not lose it.
    /** @type {NodeJS.Timeout | null} */
    let flush = null;
    current.cookies.on('changed', () => {
      flush ??= setTimeout(() => {
        flush = null;
        void current.cookies.flushStore();
      }, COOKIE_FLUSH_DELAY_MS);
    });
  }

  /** @param {string} code */
  function httpOrNetworkFailure(code) {
    const status = Number(/^HTTP (\d+)$/.exec(code)?.[1]);
    return httpFailure(status) ?? networkFailure(code, net.isOnline());
  }

  function openWindow() {
    const primary = screen.getPrimaryDisplay();
    const others = screen.getAllDisplays().filter((display) => display.id !== primary.id);
    const saved = readStateFile(stateFile);
    const state = restoreWindowState(
      saved,
      [primary, ...others].map((display) => display.workArea),
    );
    const { maximized, fullScreen, ...bounds } = state;
    const created = new BrowserWindow({
      ...bounds,
      show: false,
      title: windowTitle(),
      backgroundColor: BACKGROUND,
      darkTheme: true,
      webPreferences: {
        partition: PARTITION,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        webviewTag: false,
        devTools: development,
        spellcheck: false, // would download dictionaries on Windows
        autoplayPolicy: 'no-user-gesture-required',
        zoomFactor: 1,
      },
    });
    window = created;
    // Windows: a visible menu bar takes the keyboard on a single Alt, which the game uses.
    if (process.platform !== 'darwin') created.setMenuBarVisibility(false);
    const { webContents } = created;
    // WebRTC does not go through `webRequest`. The game has none; this closes its UDP at least.
    webContents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');

    created.once('ready-to-show', () => {
      timing.window = Math.round(Date.now() - startedAt);
      if (maximized) created.maximize();
      if (showInactive) created.showInactive();
      else created.show();
      if (fullScreen) created.setFullScreen(true);
    });
    created.on('enter-html-full-screen', () => (pageFullScreen = true));
    created.on('leave-html-full-screen', () => {
      pageFullScreen = false;
      // The page may have asked inside a full screen of the window (F11, the last start). Its "off"
      // means the window too, else the setting of the game would do nothing.
      if (created.isFullScreen()) created.setFullScreen(false);
    });
    // Left by the system or the green button: the page must know, its setting shows the state.
    created.on('leave-full-screen', () => {
      if (pageFullScreen) leavePageFullScreen();
    });
    created.on('page-title-updated', (event) => event.preventDefault());
    created.on('system-context-menu', (event) => {
      event.preventDefault();
      popupMenu();
    });
    created.on('query-session-end', systemEnds);
    webContents.on('context-menu', (_event, target) => {
      const template = editMenuTemplate(target, texts.menu);
      if (template) Menu.buildFromTemplate(template).popup({ window: created });
    });

    webContents.on('did-navigate', (_event, url) => {
      pageFullScreen = false;
      webContents.navigationHistory.clear(); // no way back by a mouse button
      if (!isGameUrl(url, gameOrigin)) return;
      wakes = 0;
      page = NO_PAGE;
      connection.opened();
    });
    webContents.on('did-finish-load', () => {
      if (isGameUrl(webContents.getURL(), gameOrigin)) {
        timing.game ??= Math.round(Date.now() - startedAt);
      }
      webContents.setZoomFactor(1);
      void probe();
    });
    webContents.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
      if (!isMainFrame || !isGameUrl(url, gameOrigin) || isExpectedAbort(code)) return;
      connection.openFailed(networkFailure(description, net.isOnline()));
    });
    webContents.on('render-process-gone', (_event, details) => {
      if (details.reason === 'clean-exit') return;
      connection.crashed(`${details.reason} ${details.exitCode}`);
    });

    keepState(created);
    const probing = setInterval(() => void probe(), PROBE_INTERVAL_MS);
    created.on('close', (event) => {
      if (leaveConfirmed || !page.world) return;
      if (performance.now() - systemEndsAt < SYSTEM_END_MS) return;
      event.preventDefault();
      void askInWorld('leave').then((leave) => {
        if (!leave) return;
        leaveConfirmed = true;
        app.quit(); // closes the window the ordinary way, so the game says goodbye to the server
      });
    });
    created.on('closed', () => {
      clearInterval(probing);
      connection.dispose();
      window = null;
    });

    showPage({ reason: 'start' });
    const readFirst = process.platform === 'win32' && saved === null;
    if (readFirst) setTimeout(() => window && void connection.tryNow(), FIRST_START_MS);
    else void connection.tryNow();
  }

  /** @param {BrowserWindow} target */
  function keepState(target) {
    /** @type {NodeJS.Timeout | undefined} */
    let timer;
    const save = () => {
      clearTimeout(timer);
      if (target.isDestroyed() || !target.isVisible()) return;
      writeStateFile(stateFile, {
        ...target.getNormalBounds(),
        maximized: target.isMaximized(),
        fullScreen: target.isFullScreen(),
      });
    };
    const later = () => {
      clearTimeout(timer);
      timer = setTimeout(save, SAVE_DELAY_MS);
    };
    target.on('resize', later);
    target.on('move', later);
    target.on('enter-full-screen', later);
    target.on('leave-full-screen', later);
    target.on('close', save);
    target.on('closed', () => clearTimeout(timer));
  }

  /** Reads the page and starts a sound that waits for a gesture. */
  async function probe() {
    const target = window;
    if (!target || connection.state !== 'open' || target.webContents.isCrashed()) return;
    const { webContents } = target;
    if (!isGameUrl(webContents.getURL(), gameOrigin)) return;
    const value = await webContents
      .executeJavaScriptInIsolatedWorld(PROBE_WORLD_ID, [{ code: PROBE_SCRIPT }])
      .catch(() => null);
    if (target.isDestroyed() || connection.state !== 'open') return;
    page = readPageState(value);
    if (page.started) connection.started();
    const visible = target.isVisible() && !target.isMinimized();
    if (!shouldWakeSound(page, { visible, wakes })) return;
    wakes += 1;
    webContents.sendInputEvent({ type: 'keyDown', keyCode: WAKE_KEY });
    webContents.sendInputEvent({ type: 'keyUp', keyCode: WAKE_KEY });
  }

  /** @param {'leave' | 'reload'} action @returns {Promise<boolean>} */
  async function askInWorld(action) {
    if (!window || asking) return false;
    asking = true;
    const { response } = await dialog.showMessageBox(window, {
      type: 'question',
      message: action === 'leave' ? texts.dialog.leaveTitle : texts.dialog.reloadTitle,
      detail: texts.dialog.inWorld,
      buttons: [texts.dialog[action], texts.dialog.stay],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    });
    asking = false;
    return response === 0;
  }

  function toggleFullScreen() {
    if (pageFullScreen) leavePageFullScreen();
    else window?.setFullScreen(!window.isFullScreen());
  }

  /** The window follows the page. */
  function leavePageFullScreen() {
    pageFullScreen = false;
    void window?.webContents
      .executeJavaScript('document.fullscreenElement && document.exitFullscreen()')
      .catch(() => {});
  }

  function windowTitle() {
    return development ? 'RonnAge (vývoj)' : 'RonnAge';
  }

  function popupMenu() {
    if (window) Menu.getApplicationMenu()?.popup({ window });
  }

  function buildMenu() {
    return Menu.buildFromTemplate(
      menuTemplate({
        platform: process.platform,
        texts: texts.menu,
        devTools: development,
        actions: {
          about: () => void showAbout(),
          toggleFullScreen,
          reload: () => void reload(),
          copyDiagnostics: () => void copyDiagnostics(),
          openInBrowser: () => void shell.openExternal(`${gameOrigin}/`),
          popup: popupMenu,
        },
      }),
    );
  }

  async function reload() {
    if (page.world && !(await askInWorld('reload'))) return;
    await connection.tryNow();
  }

  /** Version of the running game, null when it does not answer. */
  async function gameVersion() {
    try {
      const response = await session().fetch(`${gameOrigin}/api/meta`, {
        credentials: 'omit',
        signal: AbortSignal.timeout(3_000),
      });
      const meta = await response.json();
      return typeof meta.serverVersion === 'string' ? meta.serverVersion : null;
    } catch {
      return null;
    }
  }

  async function showAbout() {
    const options = {
      type: /** @type {const} */ ('info'),
      title: texts.menu.about,
      message: `RonnAge ${app.getVersion()}`,
      detail: [
        `Hra: ${(await gameVersion()) ?? '-'}`,
        `Chromium: ${process.versions.chrome}`,
        `Electron: ${process.versions.electron}`,
      ].join('\n'),
      buttons: [texts.dialog.close, texts.dialog.copyDiagnostics],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    };
    const { response } = window
      ? await dialog.showMessageBox(window, options)
      : await dialog.showMessageBox(options);
    if (response === 1) await copyDiagnostics();
  }

  async function copyDiagnostics() {
    const gpu = app.getGPUFeatureStatus();
    const metrics = app.getAppMetrics();
    const memoryKb = metrics.reduce((sum, { memory }) => sum + memory.workingSetSize, 0);
    const [width = 0, height = 0] = window?.getContentSize() ?? [];
    const scale = window ? screen.getDisplayMatching(window.getBounds()).scaleFactor : 1;
    await clipboard.writeText(
      diagnosticText(
        [
          ['RonnAge', app.getVersion()],
          ['Hra', await gameVersion()],
          ['Adresa', gameOrigin],
          ['Electron', process.versions.electron],
          ['Chromium', process.versions.chrome],
          ['Systém', `${process.platform} ${process.getSystemVersion()} ${process.arch}`],
          ['Jazyk systému', app.getPreferredSystemLanguages()[0]],
          ['Okno', `${width}x${height} @${scale}`],
          ['WebGL', gpu.webgl],
          ['Kompozice', gpu.gpu_compositing],
          ['Paměť', `${Math.round(memoryKb / 1024)} MB, procesů ${metrics.length}`],
          ['Start', `okno ${timing.window ?? '-'} ms, hra ${timing.game ?? '-'} ms`],
          ['Stav', connection.state],
        ],
        log.lines(),
      ),
    );
    const options = {
      type: /** @type {const} */ ('info'),
      message: texts.dialog.copied,
      detail: texts.dialog.copiedDetail,
      buttons: [texts.dialog.close],
      noLink: true,
    };
    if (window) await dialog.showMessageBox(window, options);
    else await dialog.showMessageBox(options);
  }
}
