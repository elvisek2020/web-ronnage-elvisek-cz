import { defineConfig } from 'tsup';

// Like the server: workspace packages export TS source, so they are bundled (and are only
// devDependencies here, so `pnpm deploy --prod` leaves them out); npm deps stay external.
export default defineConfig({
  entry: { index: 'src/index.ts' },
  format: ['esm'],
  platform: 'node',
  target: 'node26',
  outDir: 'dist',
  clean: true,
  sourcemap: true,
  noExternal: [/^@ronnage\//],
});
