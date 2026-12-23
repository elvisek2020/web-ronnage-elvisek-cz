import { defineConfig } from 'tsup';

// Workspace packages export TS source, so they are bundled; npm deps stay external and come
// from `pnpm deploy --prod` node_modules in the image.
// P1: `dist/reports.js` is the operator CLI for bug reports (`docker compose exec server node
// dist/reports.js list`), built from src/cli/reports.ts.
// M4.7: `dist/moderation.js` is the moderation CLI (reports, mute, ban, roles, audit), built from
// src/cli/moderation.ts.
// P1.2: `dist/maintenance.js` (announced maintenance) and `dist/telemetry.js` (heat map read-out).
// M5: `dist/inventory.js` is the read-only inventory CLI (show, ledger, verify), built from
// src/cli/inventory.ts.
// M6.1: `dist/quests.js` shows the quest log of a character and abandons a quest of an absent one.
export default defineConfig({
  entry: {
    index: 'src/index.ts',
    reports: 'src/cli/reports.ts',
    moderation: 'src/cli/moderation.ts',
    maintenance: 'src/cli/maintenance.ts',
    telemetry: 'src/cli/telemetry.ts',
    inventory: 'src/cli/inventory.ts',
    // M5.1: `dist/events.js` (status, start, stop, xp, history through the event_request queue).
    events: 'src/cli/events.ts',
    quests: 'src/cli/quests.ts',
  },
  format: ['esm'],
  platform: 'node',
  target: 'node26',
  outDir: 'dist',
  clean: true,
  sourcemap: true,
  noExternal: [/^@ronnage\//],
});
