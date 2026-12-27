/**
 * Entrypoint scenario: checks of the production nginx container (client image) that the M1
 * gameplay scenario does not cover. Meant for the compose stack (http://127.0.0.1:8080); under
 * the Vite dev server the asset, CSP and `/ws/api/` checks do not apply.
 *
 * - the SPA loads: index.html, its content-hashed assets (immutable cache), CSP without inline
 *   scripts, and the bundle carries the API/i18n wiring of M1;
 * - internal paths stay unreachable in any spelling: `/ws/api/*`, `/metrics`, `/ws/metrics` → 404;
 * - no CORS: neither the API nor Colyseus answers a foreign Origin with `Access-Control-*`;
 * - the proxy rejects oversized API bodies (`client_max_body_size`) with 413;
 * - M4.1: the verification link target `/verify-email` serves the SPA (index.html, no-cache), so
 *   the client can read the token from the URL fragment (`#token=…`, never sent to nginx) and
 *   POST it.
 * - P1: the reset link target `/reset-password` serves the SPA the same way (ADR 0018);
 * - M6: `/content-hash.txt` of the client build is served (never cached), see scenario `verify`;
 * - ADR 0054: `/download/` is the desktop app or a plain 404 (`downloads.ts`).
 */
import { API_ROUTES, RESET_PASSWORD_PATH, VERIFY_EMAIL_PATH } from '@ronnage/protocol';
import { E2eError, check, describeError } from './assert';
import { collectBundleFiles } from './bundle-files';
import { TIMEOUTS } from './config';
import { checkDownloads } from './downloads';
import { CONTENT_HASH_PATH, parseContentHash } from './verify';

export interface EntrypointOptions {
  baseUrl: string;
  log: (line: string) => void;
}

const FOREIGN_ORIGIN = 'https://foreign.example';

/** Strings the built client must contain (API routes, CSRF header, join options, Czech UI). */
const BUNDLE_MARKERS = [
  API_ROUTES.login,
  API_ROUTES.refresh,
  API_ROUTES.characters,
  API_ROUTES.verifyEmail,
  API_ROUTES.resendVerification,
  'x-ronnage-csrf',
  'accessToken',
  'characterId',
  'Přihlásit',
  'Strážce',
  'Runový mág',
] as const;

async function get(baseUrl: string, path: string, init: RequestInit = {}): Promise<Response> {
  try {
    return await fetch(`${baseUrl}${path}`, {
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUTS.http),
      ...init,
    });
  } catch (error) {
    throw new E2eError(`${init.method ?? 'GET'} ${path}: request failed: ${describeError(error)}`);
  }
}

export async function runEntrypoint(options: EntrypointOptions): Promise<void> {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const { log } = options;
  log(`entrypoint: ${baseUrl}`);

  // 1. SPA and assets -------------------------------------------------------------------
  log('1. index.html + assets');
  const index = await get(baseUrl, '/');
  const html = await index.text();
  check(index.status === 200, `GET /: ${index.status}, expected 200`);
  const csp = index.headers.get('content-security-policy') ?? '';
  check(csp.includes("script-src 'self'"), 'GET /: CSP header without script-src self');
  check(!/<script(?![^>]*\bsrc=)[^>]*>/i.test(html), 'GET /: index.html has an inline script');
  const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1] ?? '');
  check(
    assets.some((a) => a.endsWith('.js')),
    'GET /: index.html references no hashed JS asset',
  );
  const files = await collectBundleFiles(assets, async (asset) => {
    const response = await get(baseUrl, asset);
    const body = await response.text();
    check(response.status === 200, `GET ${asset}: ${response.status}, expected 200`);
    check(
      (response.headers.get('cache-control') ?? '').includes('immutable'),
      `GET ${asset}: not served with an immutable Cache-Control`,
    );
    return body;
  });
  const bundle = [...files]
    .filter(([path]) => path.endsWith('.js'))
    .map(([, body]) => body)
    .join('');
  for (const marker of BUNDLE_MARKERS) {
    check(bundle.includes(marker), `client bundle does not contain "${marker}"`);
  }
  log(`  ${files.size} assets, ${Math.round(bundle.length / 1024)} kB JS`);

  // 2. Internal paths -------------------------------------------------------------------
  log('2. internal paths are 404');
  const internal = [`/ws${API_ROUTES.meta}`, '/metrics', '/ws/metrics'];
  // The server reads paths without regard to case, nginx decodes them.
  internal.push('/ws/API/meta', '/ws/%61pi/meta', '/ws//Api/meta', '/ws/api', '/ws/Metrics');
  for (const path of internal) {
    const response = await get(baseUrl, path);
    await response.body?.cancel();
    check(response.status === 404, `GET ${path}: ${response.status}, expected 404`);
  }

  // The proxy lets only a real scheme through: Colyseus would never answer this one.
  const odd = await get(baseUrl, '/ws/', { headers: { 'x-forwarded-proto': 'a b' } });
  await odd.body?.cancel();
  check(odd.status < 500, `GET /ws/ with a malformed scheme: ${odd.status}`);

  // 3. No CORS --------------------------------------------------------------------------
  log('3. no CORS for a foreign origin');
  const probes: Array<[string, RequestInit]> = [
    [API_ROUTES.meta, { headers: { origin: FOREIGN_ORIGIN } }],
    [
      API_ROUTES.refresh,
      {
        method: 'OPTIONS',
        headers: {
          origin: FOREIGN_ORIGIN,
          'access-control-request-method': 'POST',
          'access-control-request-headers': 'x-ronnage-csrf',
        },
      },
    ],
    [
      '/ws/matchmake/joinOrCreate/zone',
      {
        method: 'OPTIONS',
        headers: { origin: FOREIGN_ORIGIN, 'access-control-request-method': 'POST' },
      },
    ],
  ];
  for (const [path, init] of probes) {
    const response = await get(baseUrl, path, init);
    await response.body?.cancel();
    const allowed = response.headers.get('access-control-allow-origin');
    check(
      allowed === null,
      `${init.method ?? 'GET'} ${path} from ${FOREIGN_ORIGIN}: Access-Control-Allow-Origin "${allowed}"`,
    );
  }

  // 4. Body size limit ------------------------------------------------------------------
  log('4. oversized API body is rejected by the proxy');
  const big = await get(baseUrl, API_ROUTES.login, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'oversized@ronnage.test', password: 'x'.repeat(40_000) }),
  });
  await big.body?.cancel();
  check(big.status === 413, `POST ${API_ROUTES.login} with 40 kB: ${big.status}, expected 413`);

  // 5. Verification link target (M4.1) ----------------------------------------------------
  // P1: the password reset link target is served the same way (ADR 0018).
  log(`5. ${VERIFY_EMAIL_PATH} and ${RESET_PASSWORD_PATH} serve the SPA`);
  for (const linkPath of [VERIFY_EMAIL_PATH, RESET_PASSWORD_PATH]) {
    const page = await get(baseUrl, linkPath);
    const pageHtml = await page.text();
    check(page.status === 200, `GET ${linkPath}: ${page.status}, expected 200`);
    check(
      (page.headers.get('cache-control') ?? '').includes('no-cache'),
      `GET ${linkPath}: Cache-Control "${page.headers.get('cache-control') ?? ''}", expected no-cache`,
    );
    check(pageHtml === html, `GET ${linkPath}: body is not the SPA index.html`);
  }

  // 6. Content hash of the client build (M6) ----------------------------------------------
  log(`6. ${CONTENT_HASH_PATH}`);
  const hashFile = await get(baseUrl, CONTENT_HASH_PATH);
  const hash = parseContentHash({ status: hashFile.status, body: await hashFile.text() });
  check(hash !== null, `GET ${CONTENT_HASH_PATH}: this is Vite dev, not a built client`);
  const hashCache = hashFile.headers.get('cache-control') ?? '';
  check(
    hashCache.includes('no-cache'),
    `GET ${CONTENT_HASH_PATH}: Cache-Control "${hashCache}", expected no-cache`,
  );

  // 7. Desktop app (ADR 0054) ---------------------------------------------------------------
  log('7. /download/');
  const packages = await checkDownloads((path, init) => get(baseUrl, path, init));
  log(packages > 0 ? `  ${packages} packages` : '  the service `downloads` does not run (404)');
}
