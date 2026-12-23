/**
 * What the shell allows (docs/adr/0054-desktop-shell.md). Pure functions, no Electron: every
 * security decision of the app is made here and tested in node (`test/rules.test.js`).
 */

/** The only place a shipped build ever opens. */
export const GAME_ORIGIN = 'https://ronnage.elvisek.cz';

/** Own scheme of the bundled pages (start, no connection, crash). */
export const SHELL_SCHEME = 'ronnage-shell';
export const SHELL_HOST = 'app';
export const SHELL_PAGE = `${SHELL_SCHEME}://${SHELL_HOST}/index.html`;
/** A link to this address on a bundled page means "try again now". */
export const SHELL_RETRY = `${SHELL_SCHEME}://${SHELL_HOST}/retry`;

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

/** @param {string} value */
function parse(value) {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

/**
 * The game's origin. A release build has one answer whatever the environment says; a development
 * build may point to a server on this computer.
 * @param {{ development: boolean, env: Record<string, string | undefined> }} options
 */
export function resolveGameOrigin({ development, env }) {
  const wanted = development ? env.RONNAGE_DESKTOP_URL : undefined;
  if (!wanted) return GAME_ORIGIN;
  const url = parse(wanted);
  if (!url || !/^https?:$/.test(url.protocol) || !LOOPBACK_HOSTS.has(url.hostname)) {
    throw new Error('RONNAGE_DESKTOP_URL must be an http(s) address of this computer');
  }
  return url.origin;
}

/**
 * Arguments a release build refuses to start with: Chromium would obey `--remote-debugging-port`,
 * `--host-resolver-rules`, `--proxy-server`, `--ignore-certificate-errors`… It also accepts one
 * dash, a slash on Windows and white space before the switch, so this is a list of what is allowed,
 * not of what is dangerous: arguments macOS itself adds (`-NSName value`) and `--updated` of the
 * Windows installer.
 * @param {readonly string[]} args arguments without the executable
 * @param {string} platform
 */
export function forbiddenArguments(args, platform) {
  if (platform !== 'darwin') return args.filter((arg) => arg !== '' && arg !== '--updated');
  const systemName = /^-(NS|Apple)[A-Za-z]+$/;
  return args.filter((arg, index) => {
    if (arg === '' || /^-psn_\d+_\d+$/.test(arg) || systemName.test(arg)) return false;
    // The value of a system argument starts with a letter, a digit or a bracket, never with a dash.
    return !(systemName.test(args[index - 1] ?? '') && /^[\w(][\w .,()"-]*$/.test(arg));
  });
}

/** @param {string} value @param {string} gameOrigin */
export function isGameUrl(value, gameOrigin) {
  const url = parse(value);
  // The protocol is compared too: `blob:https://game/…` has the origin of the game.
  return (
    url !== null &&
    /^https?:$/.test(url.protocol) &&
    url.origin === gameOrigin &&
    url.username === '' &&
    url.password === ''
  );
}

/** @param {string} value */
export function isShellUrl(value) {
  const url = parse(value);
  return url !== null && url.protocol === `${SHELL_SCHEME}:` && url.host === SHELL_HOST;
}

/**
 * Address for the system browser, or null. Only https, without a name and password in it.
 * @param {string} value
 */
export function externalUrl(value) {
  const url = parse(value);
  if (!url || url.protocol !== 'https:' || url.username || url.password) return null;
  return url.href;
}

/**
 * What a navigation of the main window does. Pages of the game stay in the window; its plain files
 * (`/CREDITS.md`) would replace the game without a way back, so they go to the browser.
 * @param {string} value target
 * @param {{ gameOrigin: string, from: string }} context `from` = the current page
 * @returns {'game' | 'retry' | 'external' | 'deny'}
 */
export function navigationDecision(value, { gameOrigin, from }) {
  if (isShellUrl(value)) return value === SHELL_RETRY && isShellUrl(from) ? 'retry' : 'deny';
  if (isGameUrl(value, gameOrigin)) {
    const file = new URL(value).pathname.split('/').at(-1) ?? '';
    if (!file.includes('.')) return 'game';
  }
  return externalUrl(value) ? 'external' : 'deny';
}

/**
 * Whether a page may load `value` at all (documents, scripts, images, fetch, websockets).
 * @param {string} value @param {string} gameOrigin
 */
export function isAllowedRequest(value, gameOrigin) {
  const url = parse(value);
  if (!url) return false;
  if (url.protocol === 'data:') return true;
  if (url.protocol === 'blob:') return url.origin === gameOrigin;
  if (url.protocol === 'ws:' || url.protocol === 'wss:') {
    return `${url.protocol === 'wss:' ? 'https' : 'http'}://${url.host}` === gameOrigin;
  }
  return isGameUrl(value, gameOrigin) || isShellUrl(value);
}

/**
 * Everything else (camera, microphone, position, notifications, reading the clipboard…) is denied.
 * `keyboardLock` = in its own full screen the game may keep Esc, which otherwise ends it.
 */
const GAME_PERMISSIONS = new Set(['fullscreen', 'keyboardLock', 'clipboard-sanitized-write']);

/**
 * @param {string} permission @param {string | undefined} requestingUrl URL or origin of the page
 * @param {string} gameOrigin
 */
export function isAllowedPermission(permission, requestingUrl, gameOrigin) {
  return (
    GAME_PERMISSIONS.has(permission) &&
    requestingUrl !== undefined &&
    isGameUrl(requestingUrl, gameOrigin)
  );
}
