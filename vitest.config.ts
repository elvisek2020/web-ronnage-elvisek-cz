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
] as const;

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
        // Long simulated runs over the 1 km world pass the 5 s default on a loaded machine.
        testTimeout: 20_000,
      },
    })),
  },
});
