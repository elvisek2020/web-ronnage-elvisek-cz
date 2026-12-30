// Looks for a picture: one still per pose, quickly, before a path is written (docs/trailer-tools.md). Usage:
//   node tools/trailer/scout.mjs --out <folder> --view lake_sunset --params '{"weather":"clear"}' '<pose>' '<pose>' …
// A pose is JSON like a key of `shots.json`, plus `time`; what it leaves out stays as in the pose before it.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { withChrome } from '../touch-check/chrome.mjs';
import { say } from '../touch-check/lab/lab.mjs';
import { openPhoto, startClient } from './stage.mjs';
import { sheet } from './video.mjs';

const { values: given, positionals: poses } = parseArgs({
  allowPositionals: true,
  options: {
    out: { type: 'string' },
    view: { type: 'string' },
    params: { type: 'string', default: '{}' },
    width: { type: 'string', default: '1280' },
    port: { type: 'string', default: '28320' },
    lit: { type: 'boolean', default: false },
  },
});
mkdirSync(given.out, { recursive: true });
const width = Number(given.width);
const base = await startClient(Number(given.port));
await withChrome(async (browser) => {
  const page = await openPhoto(browser, base, {
    ...{ width, height: Math.round((width * 9) / 16), sharp: 1 },
    ...{ view: given.view, params: JSON.parse(given.params), lit: given.lit },
  });
  let pose = { fov: 45, tilt: 8, h: 1.5, time: null, tide: null };
  for (const [n, text] of poses.entries()) {
    pose = { ...pose, ...JSON.parse(text) };
    const y = (await page.js(`__ronnagePhotoDrive.landAt(${pose.x}, ${pose.z})`)) + pose.h;
    await page.js(`__film.settle(${JSON.stringify({ focus: null, ...pose, y })})`);
    // The light and the leaves of a new hour take a moment.
    await page.js('(() => { for (let n = 0; n < 90; n++) __clock.step(50); })()');
    const data = await page.js(`__film.still()`);
    writeFileSync(join(given.out, `${n + 1}.jpg`), Buffer.from(data, 'base64'));
    say(`${n + 1} ${JSON.stringify(pose)}`);
  }
  const files = poses.map((_, n) => join(given.out, `${n + 1}.jpg`));
  sheet(join(given.out, 'list.jpg'), Math.min(2, files.length), 960, files);
  for (const error of page.errors) say(error);
});
process.exit(0);
