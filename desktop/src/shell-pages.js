/** Serves the bundled pages over the own scheme (never `file://`, docs/adr/0054-desktop-shell.md). */
import { readFile } from 'node:fs/promises';
import { SHELL_PAGE, SHELL_SCHEME, isShellUrl } from './rules.js';

const HTML = 'text/html; charset=utf-8';
/** The complete list: nothing else of the app can be read by a page. */
const FILES = new Map([
  ['/index.html', ['shell/index.html', HTML]],
  ['/shell.css', ['shell/shell.css', 'text/css; charset=utf-8']],
  ['/shell.js', ['shell/shell.js', 'text/javascript; charset=utf-8']],
  ['/cs.json', ['cs.json', 'application/json']],
  ['/assets/logo-wordmark.svg', ['shell/assets/logo-wordmark.svg', 'image/svg+xml']],
  ['/assets/title.webp', ['shell/assets/title.webp', 'image/webp']],
  ['/assets/cinzel.woff2', ['shell/assets/cinzel.woff2', 'font/woff2']],
  [
    '/assets/alegreya-sans-regular.woff2',
    ['shell/assets/alegreya-sans-regular.woff2', 'font/woff2'],
  ],
]);

// `connect-src` is for the texts: a page imports a JSON module under that rule.
const HEADERS = {
  'content-security-policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'cache-control': 'no-store',
};

export const SHELL_PRIVILEGES = {
  scheme: SHELL_SCHEME,
  privileges: { standard: true, secure: true, supportFetchAPI: false, corsEnabled: false },
};

/** @param {string} url @param {(path: string) => Promise<Uint8Array>} [read] @returns {Promise<Response>} */
export async function shellResponse(
  url,
  read = (path) => readFile(new URL(path, import.meta.url)),
) {
  const file = isShellUrl(url) ? FILES.get(new URL(url).pathname) : undefined;
  if (!file) return new Response('', { status: 404, headers: HEADERS });
  const [path = '', type = ''] = file;
  return new Response(new Uint8Array(await read(path)), {
    headers: { ...HEADERS, 'content-type': type },
  });
}

/**
 * @param {{ reason: string, code?: string }} page @param {string} platform
 * @param {number} [turn] in the hash: the same page shown again is not loaded again, it only hears
 *   `hashchange`
 */
export function shellPageUrl({ reason, code = '' }, platform, turn = 0) {
  return `${SHELL_PAGE}?${new URLSearchParams({ reason, code, platform }).toString()}#${turn}`;
}
