// The photo mode of the client in a browser, with its clock and its camera in the hand of a tool.
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TREE, sleep } from '../touch-check/lab/lab.mjs';

const LOAD_MS = 90_000;
/**
 * The preset „Vysoká“, only that nothing changes its shape or its light while the camera flies: a player hardly sees a tree in the
 * distance turn into a finer one, in a film it blinks. A picture may take as long as it wants here.
 */
const FILM = {
  ...{ treeLodDistanceM: 400, propViewM: 1200, landmarkViewM: 1500, groundCoverDistanceM: 70 },
  ...{ animationLodDistanceM: 300, maxAnimatedFigures: 200, nightLightPool: 24 },
};

/** The client alone, the photo mode needs no server. Answers its address; it ends with the tool. */
export async function startClient(port) {
  const cache = mkdtempSync(join(tmpdir(), 'ronnage-trailer-'));
  const child = spawn(
    process.execPath,
    [fileURLToPath(new URL('../touch-check/lab/vite.mjs', import.meta.url))],
    {
      env: { ...process.env, LAB_TREE: TREE, LAB_PORT: String(port), LAB_CACHE: cache },
      stdio: ['ignore', 'ignore', 'inherit'],
    },
  );
  process.once('exit', () => {
    child.kill('SIGTERM');
    rmSync(cache, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => process.exit(1));
  const base = `http://127.0.0.1:${port}`;
  for (const started = Date.now(); Date.now() - started < LOAD_MS; await sleep(200)) {
    if (child.exitCode !== null) break;
    const up = await fetch(base).then(
      ({ ok }) => ok,
      () => false,
    );
    if (up) return base;
  }
  throw new Error('the client did not start');
}

/** Runs in the page. `settle` = waits until the world around a pose is complete, `frame` = one picture `ms` later. */
const film = (width, height) => `(() => {
  const small = new OffscreenCanvas(${width}, ${height});
  const pen = small.getContext('2d', { alpha: false, willReadFrequently: true });
  pen.imageSmoothingQuality = 'high';
  const nap = (ms) => new Promise((done) => setTimeout(done, ms));
  const draw = () => pen.drawImage(document.querySelector('#viewport canvas'), 0, 0, ${width}, ${height});
  window.__film = {
    waits: 0,
    async settle(pose) {
      __ronnagePhotoDrive.pose(pose);
      __clock.step(0);
      for (let calm = 0, turns = 0; calm < 3; turns++) {
        if (turns > 8000) throw new Error('the world is never complete: ' + __ronnagePhotoDrive.pending());
        await nap(4);
        __clock.step(0);
        calm = __ronnagePhotoDrive.pending() === 0 ? calm + 1 : 0;
      }
    },
    /** \`to\` = address that takes the picture as raw RGBA, null = only move on. */
    async frame(pose, ms, to) {
      __ronnagePhotoDrive.pose(pose);
      __clock.step(ms);
      while (__ronnagePhotoDrive.pending() > 0) {
        this.waits++;
        await nap(4);
        __clock.step(0);
      }
      if (to === null) return;
      draw();
      const { data } = pen.getImageData(0, 0, ${width}, ${height});
      const answer = await fetch(to, { method: 'POST', body: data });
      if (!answer.ok) throw new Error('the picture was not taken');
    },
    async still() {
      __clock.step(0);
      draw();
      const bytes = new Uint8Array(await (await small.convertToBlob({ type: 'image/jpeg', quality: 0.92 })).arrayBuffer());
      let text = '';
      for (let n = 0; n < bytes.length; n += 8192) text += String.fromCharCode(...bytes.subarray(n, n + 8192));
      return btoa(text);
    },
  };
  __clock.hold();
})()`;

/** A page of the photo mode, complete and with its time standing still. */
export async function openPhoto(
  browser,
  base,
  { width, height, sharp, view, params = {}, lit = false, awake = null },
) {
  const page = await browser.page({
    ...{ width, height, touch: false, still: false, scale: sharp },
    script: readFileSync(new URL('clock.js', import.meta.url), 'utf8'),
  });
  const address = new URLSearchParams({
    ...{ debug: 'photo', view, quality: 'high', fixedres: '1' },
    qset: Object.entries({ ...FILM, ...(sharp > 1 && { pixelRatioCap: sharp }) })
      .map(([field, value]) => `${field}:${value}`)
      .join(','),
    ...params,
  });
  await page.goto(`${base}/?${address}`);
  await page.until('globalThis.__ronnagePhoto?.ready', `${view} is ready`, LOAD_MS);
  if (await page.js('document.documentElement.dataset.photoTimedOut ?? ""'))
    throw new Error(`${view} never got ready`);
  await page.js(film(width, height));
  if (lit) await page.js('__ronnagePhotoDrive.beacon(true)');
  if (awake) await page.js(`__ronnagePhotoDrive.awake(${JSON.stringify(awake)})`);
  return page;
}
