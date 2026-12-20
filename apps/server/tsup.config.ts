import { defineConfig } from 'tsup';

// Workspace packages export TS source, so they are bundled; npm deps stay external and come
// from `pnpm deploy --prod` node_modules in the image.
export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'],
  platform: 'node',
  target: 'node26',
  outDir: 'dist',
  clean: true,
  sourcemap: true,
  noExternal: [/^@ronnage\//],
});
