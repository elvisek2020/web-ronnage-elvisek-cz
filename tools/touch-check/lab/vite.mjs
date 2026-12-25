// The client of a tree from Vite against the server of `server.mjs`; no reloading, no watching. A script for the
// page (LAB_SCRIPT, a URL) comes in here, so no file of the client knows about the tools.
const tree = process.env.LAB_TREE;
const port = Number(process.env.LAB_PORT);
const script = process.env.LAB_SCRIPT;
process.env.RONNAGE_SERVER_URL = `http://127.0.0.1:${port + 2}`;
const { createServer } = await import(`${tree}/apps/client/node_modules/vite/dist/node/index.js`);
const server = await createServer({
  configFile: `${tree}/apps/client/vite.config.ts`,
  root: `${tree}/apps/client`,
  cacheDir: process.env.LAB_CACHE,
  plugins: script
    ? [
        {
          name: 'lab-script',
          transformIndexHtml: () => [
            { tag: 'script', attrs: { src: script }, injectTo: 'head-prepend' },
          ],
        },
      ]
    : [],
  server: { host: '127.0.0.1', port, strictPort: true, hmr: false, watch: null },
});
await server.listen();
process.on('SIGTERM', () => process.exit(0));
