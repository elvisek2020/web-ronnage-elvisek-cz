import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { ZoneMap, ZoneScene } from '@ronnage/content-schema';
import { defineConfig, loadEnv, type Plugin } from 'vite';

const repoRoot = new URL('../../', import.meta.url);

const { version } = JSON.parse(readFileSync(new URL('version.json', repoRoot), 'utf8')) as {
  version: string;
};

/** The parts of the content bundle the client build reads (validated by content-build). */
interface ClientBundleView {
  i18n?: { cs?: unknown };
  /** Client audio manifest (M4.4), validated by content-build; absent without content/audio.yaml. */
  audio?: unknown;
  zones?: Record<string, { map?: unknown }>;
  maps?: Record<string, ZoneMap>;
}

function bundlePathOf(env: Record<string, string>): string {
  return (
    env.RONNAGE_CONTENT_BUNDLE ??
    fileURLToPath(new URL('content/dist/content.bundle.json', repoRoot))
  );
}

function readBundle(bundlePath: string): ClientBundleView {
  let raw: string;
  try {
    raw = readFileSync(bundlePath, 'utf8');
  } catch {
    throw new Error(`Content bundle not found at ${bundlePath}. Run \`pnpm content:build\` first.`);
  }
  return JSON.parse(raw) as ClientBundleView;
}

/**
 * The client localises with the catalog compiled into the content bundle (`pnpm content:build`).
 * Only the i18n part is baked into the build; mob/item data stays on the server.
 */
function czechCatalogOf(bundle: ClientBundleView, bundlePath: string): Record<string, string> {
  const catalog = bundle.i18n?.cs;
  if (
    typeof catalog !== 'object' ||
    catalog === null ||
    !Object.values(catalog).every((value) => typeof value === 'string')
  ) {
    throw new Error(`Content bundle ${bundlePath} has no valid i18n.cs catalog.`);
  }
  return catalog as Record<string, string>;
}

/**
 * zone id -> scene (the zone's compiled map without the navigation grid). Zones without a map
 * are left out; the client draws its flat fallback ground for them.
 */
function zoneScenesOf(bundle: ClientBundleView): Record<string, ZoneScene> {
  const scenes: Record<string, ZoneScene> = {};
  const maps = bundle.maps ?? {};
  for (const [zoneId, zone] of Object.entries(bundle.zones ?? {}).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  )) {
    if (typeof zone.map !== 'string') continue;
    const map = maps[zone.map];
    if (!map) throw new Error(`Zone ${zoneId} references unknown map ${zone.map}.`);
    // The client never receives the walkability grid (the server decides where one can walk).
    const { nav: _nav, ...scene } = map;
    scenes[zoneId] = scene;
  }
  return scenes;
}

const ZONE_SCENES_ID = 'virtual:ronnage-zone-scenes';
const RESOLVED_ZONE_SCENES_ID = `\0${ZONE_SCENES_ID}`;

/**
 * Serves `virtual:ronnage-zone-scenes` (`export default { [zoneId]: ZoneScene }`) from the content
 * bundle (ADR 0007 §4). The client imports it dynamically, so it becomes its own hashed chunk.
 */
function ronnageZoneScenes(bundlePath: string): Plugin {
  return {
    name: 'ronnage-zone-scenes',
    resolveId(id) {
      return id === ZONE_SCENES_ID ? RESOLVED_ZONE_SCENES_ID : null;
    },
    load(id) {
      if (id !== RESOLVED_ZONE_SCENES_ID) return null;
      // Re-read on every load so `pnpm content:build` during `vite dev` is picked up on reload.
      this.addWatchFile(bundlePath);
      const scenes = zoneScenesOf(readBundle(bundlePath));
      // JSON.parse of a string literal parses faster than an equivalent object literal.
      return `export default JSON.parse(${JSON.stringify(JSON.stringify(scenes))});\n`;
    },
  };
}

export default defineConfig(({ mode }) => {
  // RONNAGE_* from the shell or the repo-root .env (shared with docker compose and `pnpm dev`).
  // Config-only: nothing from here reaches client code except the `define`s below.
  const env = loadEnv(mode, fileURLToPath(repoRoot), 'RONNAGE_');
  // Same topology as production nginx: /ws/* -> server (prefix stripped, websockets),
  // /api/* -> server (path kept), /health -> server.
  const serverUrl = env.RONNAGE_SERVER_URL ?? 'http://127.0.0.1:2567';
  const bundlePath = bundlePathOf(env);
  const bundle = readBundle(bundlePath);

  return {
    plugins: [ronnageZoneScenes(bundlePath)],
    define: {
      __APP_VERSION__: JSON.stringify(version),
      __I18N_CATALOG_CS__: JSON.stringify(czechCatalogOf(bundle, bundlePath)),
      __AUDIO_MANIFEST__: JSON.stringify(bundle.audio ?? null),
    },
    server: {
      host: '127.0.0.1',
      port: 5173,
      strictPort: true,
      proxy: {
        '/ws': {
          target: serverUrl,
          ws: true,
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/ws/, ''),
        },
        // HTTP API (auth, characters): forwarded unchanged; the server mounts it at /api.
        '/api': { target: serverUrl, changeOrigin: true },
        '/health': { target: serverUrl, changeOrigin: true },
      },
    },
    preview: {
      host: '127.0.0.1',
      port: 4173,
      strictPort: true,
    },
    build: {
      outDir: 'dist',
      // Source maps would publish the client source through the public entrypoint.
      sourcemap: false,
      // three.js alone is ~540 kB minified; it gets its own long-cacheable chunk.
      chunkSizeWarningLimit: 600,
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [{ name: 'three', test: /node_modules[\\/]three[\\/]/ }],
          },
        },
      },
    },
  };
});
