// Films a flight of the camera through the world, picture by picture (docs/trailer-tools.md). Usage:
//   node tools/trailer/fly.mjs --out <folder> [--shots 7,3] [--fps 60] [--sharp 2] [--draft] [--tall]
import { mkdirSync, readFileSync } from 'node:fs';
import http from 'node:http';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { withChrome } from '../touch-check/chrome.mjs';
import { say } from '../touch-check/lab/lab.mjs';
import { fullKeys, poseAt } from './path.mjs';
import { openPhoto, startClient } from './stage.mjs';
import { encoder, even, popsOf, stills } from './video.mjs';

const { values: given } = parseArgs({
  options: {
    out: { type: 'string' },
    shots: { type: 'string', default: '' },
    fps: { type: 'string', default: '60' },
    sharp: { type: 'string', default: '1' },
    draft: { type: 'boolean', default: false },
    tall: { type: 'boolean', default: false },
    port: { type: 'string', default: '28310' },
  },
});
if (!given.out) throw new Error('--out <folder> is missing');
const out = given.out;
mkdirSync(out, { recursive: true });
const wide = given.draft ? [960, 540] : [1920, 1080];
const [WIDTH, HEIGHT] = given.tall ? wide.toReversed() : wide;
const sharp = given.draft ? 1 : Number(given.sharp);
const fps = given.draft ? 15 : Number(given.fps);
const port = Number(given.port);
/** The world gets this long to settle (leaves, water, people on their way) before the first picture (s). */
const SETTLE_S = 2;

const wanted = given.shots.split(',').filter(Boolean);
const shots = JSON.parse(readFileSync(new URL('shots.json', import.meta.url), 'utf8')).filter(
  ({ id }) => wanted.length === 0 || wanted.includes(id),
);
if (shots.length === 0) throw new Error(`no such shot: ${given.shots}`);

/** Pictures come from the page as bytes, one at a time. */
let take = null;
const receiver = http.createServer((request, response) => {
  response.setHeader('access-control-allow-origin', '*');
  const parts = [];
  request.on('data', (part) => parts.push(part));
  request.on('end', async () => {
    await take?.(Buffer.concat(parts));
    response.end();
  });
});
await new Promise((up) => receiver.listen(port + 1, '127.0.0.1', up));
const to = `http://127.0.0.1:${port + 1}`;

/** A phone sees a narrow strip of the land: the lens is wider, unless the shot has a way of its own for it (`tall`). */
function tallKeys({ keys, tall }) {
  const wider = (fov) => (2 * Math.atan(Math.tan((fov * Math.PI) / 360) * 1.5) * 180) / Math.PI;
  return tall ?? keys.map((key) => (key.fov ? { ...key, fov: wider(key.fov) } : key));
}

async function film(browser, shot) {
  const started = Date.now();
  const page = await openPhoto(browser, base, {
    ...{ width: WIDTH, height: HEIGHT, sharp, view: shot.view, params: shot.params },
    ...{ lit: shot.lit, awake: shot.awake },
  });
  const land = (x, z) => page.js(`__ronnagePhotoDrive.landAt(${x}, ${z})`);
  const keys = [];
  for (const { h, ...key } of given.tall ? tallKeys(shot) : shot.keys)
    keys.push({
      ...key,
      ...(h !== undefined && {
        y: (await land(key.x ?? keys.at(-1)?.x, key.z ?? keys.at(-1)?.z)) + h,
      }),
    });
  const way = fullKeys(keys);
  const whole = shot.seconds + 2 * shot.handle;
  const pictures = Math.round(whole * fps);
  /** A value that runs evenly over the film proper and stands still in the handles; null = as in the address. */
  const during = (span, n) => {
    if (!span) return null;
    const seconds = n / fps - shot.handle;
    return span[0] + (span[1] - span[0]) * Math.min(1, Math.max(0, seconds / shot.seconds));
  };
  const at = (n) => {
    const t = n / (pictures - 1);
    return JSON.stringify({
      focus: shot.focus ?? null,
      time: during(shot.time, n),
      tide: during(shot.tide, n),
      ...poseAt(way, t, shot.handle / whole),
    });
  };
  // Once along the whole way, so everything it passes is there before the first picture.
  for (let n = 0; n <= 12; n++) await page.js(`__film.settle(${at((n / 12) * (pictures - 1))})`);
  await page.js(`__film.settle(${at(0)})`);
  for (let n = 0; n < SETTLE_S * 60; n++)
    await page.js(`__film.frame(${at(0)}, ${1000 / 60}, null)`);
  await page.js('__film.waits = 0');

  const file = join(out, `${shot.id}.mov`);
  const into = encoder(file, WIDTH, HEIGHT, fps);
  take = (picture) => into.push(picture);
  const wakes = shot.awaken && Math.round((shot.handle + shot.awaken.after) * fps);
  for (let n = 0; n < pictures; n++) {
    if (n === wakes) await page.js(`__ronnagePhotoDrive.awaken('${shot.awaken.id}')`);
    await page.js(`__film.frame(${at(n)}, ${1000 / fps}, '${to}')`);
  }
  take = null;
  const count = await into.end();
  const waits = await page.js('__film.waits');
  stills(file, join(out, `${shot.id}-list.jpg`), 3, 960, [
    shot.handle,
    whole / 2,
    whole - shot.handle,
  ]);
  even(file, join(out, `${shot.id}-nahled.mp4`), {
    fps,
    codec: 'h264',
    mbit: 16,
    from: 0,
    to: whole,
  });
  // A single small piece is a leaf in front of the light, a waking stone is meant to flash.
  const pops = popsOf(file).filter(({ pieces }) => pieces > 1);
  for (const { picture, pieces, x, y } of pops)
    say(
      `  something jumps in picture ${picture} (${(picture / fps).toFixed(2)} s) at ${x}, ${y}, ${pieces} pieces`,
    );
  const errors = page.errors.length > 0 ? `, errors: ${page.errors.join(' | ')}` : '';
  await page.close();
  say(
    `${shot.id} ${shot.name}: ${count} pictures, waited for the land ${waits}×, ${Math.round((Date.now() - started) / 1000)} s${errors}`,
  );
}

const base = await startClient(port);
await withChrome(async (browser) => {
  for (const shot of shots) await film(browser, shot);
});
process.exit(0);
