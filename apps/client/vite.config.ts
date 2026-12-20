import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';

const repoRoot = new URL('../../', import.meta.url);

const { version } = JSON.parse(readFileSync(new URL('version.json', repoRoot), 'utf8')) as {
  version: string;
};

/**
 * The client localises with the catalog compiled into the content bundle (`pnpm content:build`).
 * Only the i18n part is baked into the build; mob/item data stays on the server.
 */
function loadCzechCatalog(env: Record<string, string>): Record<string, string> {
  const bundlePath =
    env.RONNAGE_CONTENT_BUNDLE ??
    fileURLToPath(new URL('content/dist/content.bundle.json', repoRoot));
  let raw: string;
  try {
    raw = readFileSync(bundlePath, 'utf8');
  } catch {
    throw new Error(`Content bundle not found at ${bundlePath}. Run \`pnpm content:build\` first.`);
  }
  const bundle = JSON.parse(raw) as { i18n?: { cs?: unknown } };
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

export default defineConfig(({ mode }) => {
  // RONNAGE_* from the shell or the repo-root .env (shared with docker compose and `pnpm dev`).
  // Config-only: nothing from here reaches client code except the `define`s below.
  const env = loadEnv(mode, fileURLToPath(repoRoot), 'RONNAGE_');
  // Same topology as production nginx: /ws/* -> server (prefix stripped, websockets), /health -> server.
  const serverUrl = env.RONNAGE_SERVER_URL ?? 'http://127.0.0.1:2567';

  return {
    define: {
      __APP_VERSION__: JSON.stringify(version),
      __I18N_CATALOG_CS__: JSON.stringify(loadCzechCatalog(env)),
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
