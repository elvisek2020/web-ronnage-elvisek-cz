/**
 * Shell scenario (M4.4, docs/milestones/M4.4.md §14): M4.4 is client-only, so this checks what
 * a script can see of the built client without a browser. Works against the compose entrypoint
 * (nginx) and `vite preview` of a fresh `pnpm build`; under the Vite dev server (no bundle) the
 * bundle checks are skipped with a note.
 *
 * - the SPA loads: index.html, its scripts and stylesheets answer 200 with JS/CSS;
 * - the bundle carries the M4.4 wiring: the settings key `ronnage.settings.v1`, the baked audio
 *   manifest (`__AUDIO_MANIFEST__`: every file path of `content/audio.yaml`), the art slots and
 *   the new Czech screens (title menu, game menu, settings, controls, lobby);
 * - the stylesheet carries the shell, settings and lobby styles;
 * - audio: every file of `content/audio.yaml` is served from `/audio/<path>` with an audio type
 *   (the CC0 files ship in the repo, so a missing one fails);
 * - art slots: `/art/*` either serve the real file (image type) or fall back to 404 / the SPA's
 *   text/html – both are "missing" for the client, which then keeps its CSS fallback;
 * - nothing server-side changed: `GET /api/meta` still reports `PROTOCOL_VERSION`.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { API_ROUTES, PROTOCOL_VERSION } from '@ronnage/protocol';
import { E2eError, check, describeError } from './assert';
import { TIMEOUTS } from './config';

export interface ShellOptions {
  baseUrl: string;
  log: (line: string) => void;
}

const AUDIO_MANIFEST_FILE = fileURLToPath(new URL('../../../content/audio.yaml', import.meta.url));

/** Audio files the manifest may reference (`AUDIO_FILE_EXTENSIONS` in content-schema). */
const AUDIO_PATH = /\b(?:music|ambient|sfx|ui)\/[\w.-]+\.(?:ogg|opus|mp3|m4a|wav|webm)\b/g;

/**
 * Every file path in an audio manifest (`content/audio.yaml`), in order and without duplicates.
 * Comment lines are skipped; the YAML is validated by `pnpm content:check`, so a path scan is
 * enough here (the e2e tool has no YAML dependency).
 */
export function audioManifestPaths(yaml: string): string[] {
  const paths = new Set<string>();
  for (const line of yaml.split(/\r?\n/)) {
    const code = line.replace(/(^|\s)#.*$/, '');
    for (const match of code.matchAll(AUDIO_PATH)) paths.add(match[0]);
  }
  return [...paths];
}

/** Strings the built client must contain after M4.4 (keys, slots, Czech UI of the new screens). */
const BUNDLE_MARKERS = [
  'ronnage.settings.v1',
  'art/title.webp',
  'art/lobby.webp',
  'art/logo-wordmark.svg',
  'Herní nabídka',
  'Pokračovat ve hře',
  'Opustit svět',
  'Nastavení',
  'Ovládání',
  'Kvalita grafiky',
  'Celková hlasitost',
  'Vstoupit do světa',
] as const;

/** Class names of the M4.4 stylesheets (shell.css, settings.css, lobby.css). */
const CSS_MARKERS = ['menu-item', 'game-menu', 'settings', 'fps-meter', 'character-preview'];

/** Art slots (§12) and the content types that count as "present". */
const ART_SLOTS = [
  { path: '/art/title.webp', type: /^image\// },
  { path: '/art/lobby.webp', type: /^image\// },
  { path: '/art/logo-wordmark.svg', type: /^image\/svg/ },
] as const;

/** Content types an audio file may be served with (`.m4a` as audio/mp4 or audio/x-m4a etc.). */
const AUDIO_TYPE = /^(audio\/|video\/(mp4|ogg|webm)|application\/ogg)/;

async function get(baseUrl: string, path: string): Promise<Response> {
  try {
    return await fetch(`${baseUrl}${path}`, {
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUTS.http),
    });
  } catch (error) {
    throw new E2eError(`GET ${path}: request failed: ${describeError(error)}`);
  }
}

function assetPaths(html: string, pattern: RegExp): string[] {
  return [...html.matchAll(pattern)].map((match) => match[1] ?? '').filter(Boolean);
}

export async function runShell(options: ShellOptions): Promise<void> {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const { log } = options;
  log(`shell (M4.4): ${baseUrl}`);
  const audioPaths = audioManifestPaths(readFileSync(AUDIO_MANIFEST_FILE, 'utf8'));
  check(audioPaths.length > 0, 'content/audio.yaml lists no audio file');

  // 1. SPA and assets -------------------------------------------------------------------
  log('1. index.html, scripts and stylesheets');
  const index = await get(baseUrl, '/');
  check(index.status === 200, `GET / → ${index.status}, expected 200`);
  const html = await index.text();
  check(html.includes('id="hud"'), 'index.html has no #hud mount point');
  const scripts = assetPaths(html, /<script[^>]+src="([^"]+)"/g).filter(
    (src) => !src.startsWith('/@vite/'),
  );
  const styles = assetPaths(html, /<link[^>]+rel="stylesheet"[^>]+href="([^"]+)"/g);
  check(scripts.length > 0, 'index.html references no module script');
  const devServer = scripts.some((src) => src.startsWith('/src/'));
  if (devServer) {
    log('  Vite dev server (no bundle): bundle and stylesheet checks skipped');
  } else {
    let bundle = '';
    for (const src of scripts) {
      const response = await get(baseUrl, src);
      const type = response.headers.get('content-type') ?? '';
      check(response.status === 200, `GET ${src} → ${response.status}`);
      check(type.includes('javascript'), `GET ${src}: content-type "${type}", expected JS`);
      bundle += await response.text();
    }
    // Lazily loaded chunks (zone scenes, three) are referenced from the entry; the markers
    // live in the entry chunk itself.
    log(`  ${scripts.length} script(s), ${(bundle.length / 1024).toFixed(0)} KiB entry code`);

    // 2. M4.4 wiring in the bundle -----------------------------------------------------
    log(
      `2. bundle carries settings key, audio manifest (${audioPaths.length} files), art slots and new screens`,
    );
    const missing = [...BUNDLE_MARKERS, ...audioPaths].filter((marker) => !bundle.includes(marker));
    check(missing.length === 0, `bundle lacks M4.4 markers: ${missing.join(', ')}`);

    // 3. Stylesheets -----------------------------------------------------------------
    log('3. stylesheets carry shell, settings and lobby styles');
    check(styles.length > 0, 'index.html references no stylesheet');
    let css = '';
    for (const href of styles) {
      const response = await get(baseUrl, href);
      const type = response.headers.get('content-type') ?? '';
      check(response.status === 200, `GET ${href} → ${response.status}`);
      check(type.includes('css'), `GET ${href}: content-type "${type}", expected CSS`);
      css += await response.text();
    }
    const missingCss = CSS_MARKERS.filter((marker) => !css.includes(`.${marker}`));
    check(missingCss.length === 0, `stylesheet lacks M4.4 classes: ${missingCss.join(', ')}`);
  }

  // 4. Audio files and art slots ------------------------------------------------------------
  log(`4. audio files of content/audio.yaml are served (${audioPaths.length})`);
  const types = new Set<string>();
  for (const path of audioPaths) {
    const response = await get(baseUrl, `/audio/${path}`);
    const type = response.headers.get('content-type') ?? '';
    const size = (await response.arrayBuffer()).byteLength;
    check(
      response.status === 200 && AUDIO_TYPE.test(type) && size > 0,
      `/audio/${path}: ${response.status} "${type || 'no type'}" (${size} B), expected the audio file`,
    );
    types.add(type);
  }
  log(`  all present (${[...types].join(', ')})`);

  log('  art slots: real file or a clean "missing" answer');
  for (const slot of ART_SLOTS) {
    const response = await get(baseUrl, slot.path);
    const type = response.headers.get('content-type') ?? '';
    await response.arrayBuffer();
    if (response.status === 200 && slot.type.test(type)) {
      log(`  ${slot.path}: present (${type})`);
    } else {
      const fallback =
        response.status === 404 || (response.status === 200 && type.startsWith('text/html'));
      check(
        fallback,
        `${slot.path}: ${response.status} "${type}" is neither the asset nor 404/SPA fallback`,
      );
      log(`  ${slot.path}: missing (${response.status} ${type || 'no type'}) → client fallback`);
    }
  }

  // 5. Server side unchanged --------------------------------------------------------------
  log('5. protocol unchanged');
  const meta = await get(baseUrl, API_ROUTES.meta);
  check(meta.status === 200, `GET ${API_ROUTES.meta} → ${meta.status}`);
  const body = (await meta.json()) as { protocolVersion?: unknown };
  check(
    body.protocolVersion === PROTOCOL_VERSION,
    `protocolVersion ${String(body.protocolVersion)}, expected ${PROTOCOL_VERSION}`,
  );
  log(`  /api/meta protocolVersion ${PROTOCOL_VERSION}`);
}
