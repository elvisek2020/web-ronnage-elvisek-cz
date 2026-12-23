/** Applies `rules.js` to Electron: the session, every web contents, certificates. */
import { app, shell } from 'electron';
import {
  externalUrl,
  isAllowedPermission,
  isAllowedRequest,
  isGameUrl,
  isShellUrl,
  navigationDecision,
} from './rules.js';

const EXTERNAL_INTERVAL_MS = 1_000;

/** Opens a link in the system browser: https only, at most one per second. */
function createExternalOpener() {
  let last = Number.NEGATIVE_INFINITY;
  return (/** @type {string} */ value) => {
    const url = externalUrl(value);
    const now = performance.now();
    if (!url || now - last < EXTERNAL_INTERVAL_MS) return;
    last = now;
    void shell.openExternal(url);
  };
}

/** @param {Electron.Session} session @param {string} gameOrigin */
export function guardSession(session, gameOrigin) {
  session.setPermissionRequestHandler((_contents, permission, callback, details) => {
    callback(isAllowedPermission(permission, details.requestingUrl, gameOrigin));
  });
  session.setPermissionCheckHandler((_contents, permission, requestingOrigin) =>
    isAllowedPermission(permission, requestingOrigin, gameOrigin),
  );
  session.setDevicePermissionHandler(() => false);
  session.on('will-download', (event) => event.preventDefault());
}

/**
 * Every web contents of the app, whatever creates it.
 * @param {{ gameOrigin: string, onRetry: () => void, onBlocked: (text: string) => void }} options
 */
export function guardContents({ gameOrigin, onRetry, onBlocked }) {
  const openExternal = createExternalOpener();

  app.on('web-contents-created', (_created, contents) => {
    contents.setWindowOpenHandler(({ url }) => {
      openExternal(url);
      return { action: 'deny' };
    });
    contents.on('will-attach-webview', (event) => event.preventDefault());

    /** @param {{ url: string, isMainFrame: boolean, preventDefault: () => void }} details */
    const onNavigate = (details) => {
      const from = contents.getURL();
      const decision = navigationDecision(details.url, { gameOrigin, from });
      if (decision === 'game' && !isShellUrl(from)) return;
      details.preventDefault();
      if (!details.isMainFrame) return;
      if (decision === 'retry') onRetry();
      else if (decision === 'external') openExternal(details.url);
    };
    contents.on('will-frame-navigate', onNavigate);
    // A redirect of the game's own page may only lead to the game, never on to a browser.
    contents.on('will-redirect', (details) => {
      if (navigationDecision(details.url, { gameOrigin, from: '' }) === 'game') return;
      details.preventDefault();
      onBlocked('ERR_UNSAFE_REDIRECT');
    });
  });

  // Chromium would pick the first client certificate of the system by itself.
  app.on('select-client-certificate', (event, _contents, _url, _list, callback) => {
    event.preventDefault();
    callback();
  });
}

/**
 * The one `webRequest` hook of each kind (Electron keeps only the last listener).
 * @param {Electron.Session} session
 * @param {{ gameOrigin: string, onGameStatus: (status: number) => boolean,
 *   onScriptError: (code: string) => void }} options `onGameStatus` returns whether to show the page
 */
export function guardRequests(session, { gameOrigin, onGameStatus, onScriptError }) {
  const { webRequest } = session;
  webRequest.onBeforeRequest((details, callback) => {
    callback({ cancel: !isAllowedRequest(details.url, gameOrigin) });
  });
  webRequest.onHeadersReceived((details, callback) => {
    const page = details.resourceType === 'mainFrame' && !isShellUrl(details.url);
    callback({ cancel: page && !onGameStatus(details.statusCode) });
  });
  // Not the script of the bundled page: the navigation to the game cuts it off.
  const gameScript = (/** @type {{ resourceType: string, url: string }} */ details) =>
    details.resourceType === 'script' && isGameUrl(details.url, gameOrigin);
  webRequest.onCompleted((details) => {
    if (gameScript(details) && details.statusCode >= 400) {
      onScriptError(`HTTP ${details.statusCode}`);
    }
  });
  webRequest.onErrorOccurred((details) => {
    if (gameScript(details) && !details.error.includes('ERR_ABORTED')) {
      onScriptError(details.error);
    }
  });
}
