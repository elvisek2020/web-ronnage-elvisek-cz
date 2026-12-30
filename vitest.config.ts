import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import { ronnageQuests } from './apps/client/vite-quests.ts';

/** One Vitest project per workspace package; run a single one with `vitest run --project <name>`. */
const projects = [
  { name: 'sim', dir: 'packages/sim' },
  { name: 'protocol', dir: 'packages/protocol' },
  { name: 'shared', dir: 'packages/shared' },
  { name: 'content-schema', dir: 'packages/content-schema' },
  { name: 'content-build', dir: 'tools/content-build' },
  { name: 'sim-runner', dir: 'tools/sim-runner' },
  { name: 'map-gen', dir: 'tools/map-gen' },
  { name: 'asset-pipeline', dir: 'tools/asset-pipeline' },
  { name: 'loadtest', dir: 'tools/loadtest' },
  { name: 'e2e', dir: 'tools/e2e' },
  { name: 'mail-sink', dir: 'tools/mail-sink' },
  { name: 'server', dir: 'apps/server' },
  { name: 'client', dir: 'apps/client' },
  { name: 'bots', dir: 'apps/bots' },
  { name: 'eslint-config', dir: 'tools/eslint-config' },
  { name: 'coupling', dir: 'tools/coupling' },
  { name: 'trailer', dir: 'tools/trailer' },
] as const;

/**
 * A limit only ends a hang, it never judges the work: the long ones (simulated chapters, fights, the map, the whole content) take half a minute alone and
 * many times that beside other builds. So no such test has a number of its own, and load never makes one red.
 */
const LONG = new Set(['sim-runner', 'map-gen', 'content-build', 'loadtest', 'bots']);
const LONG_MS = 1_200_000;
const LIMIT_MS = 240_000;

/** M6.1: tests of the client read the real quest catalog (null without `pnpm content:build`). */
const bundlePath = fileURLToPath(new URL('content/dist/content.bundle.json', import.meta.url));

export default defineConfig({
  test: {
    passWithNoTests: true,
    projects: projects.map(({ name, dir }) => ({
      ...(name === 'client' ? { plugins: [ronnageQuests(bundlePath, { optional: true })] } : {}),
      test: {
        name,
        include: [`${dir}/src/**/*.test.ts`, `${dir}/test/**/*.test.ts`, `${dir}/*.test.js`],
        environment: 'node',
        testTimeout: LONG.has(name) ? LONG_MS : LIMIT_MS,
        // The same work also stands in `beforeAll`.
        hookTimeout: LONG.has(name) ? LONG_MS : LIMIT_MS,
      },
    })),
  },
});
