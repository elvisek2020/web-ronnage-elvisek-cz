import { defineConfig } from 'tsup';

// Workspace packages export TS source, so they are bundled; npm deps stay external and come
// from `pnpm deploy --prod` node_modules in the image.
// P1: `dist/reports.js` is the operator CLI for bug reports (`docker compose exec server node
// dist/reports.js list`), built from src/cli/reports.ts.
// M4.7: `dist/moderation.js` is the moderation CLI (reports, mute, ban, roles, audit), built from
// src/cli/moderation.ts.
export default defineConfig({
  entry: {
    index: 'src/index.ts',
    reports: 'src/cli/reports.ts',
    moderation: 'src/cli/moderation.ts',
  },
  format: ['esm'],
  platform: 'node',
  target: 'node26',
  outDir: 'dist',
  clean: true,
  sourcemap: true,
  noExternal: [/^@ronnage\//],
});
