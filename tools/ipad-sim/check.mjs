#!/usr/bin/env node
// The real game in real Safari of iPadOS, in the simulator, without a window; not part of CI (docs/touch-tools.md).
//
//   node tools/ipad-sim/check.mjs [--pad 13|11|mini] [--upright] [--tree <folder>] [--out <folder for pictures>]
//
// Prints what fingers, two fingers, a hold and the software keyboard did. A person reads it: many answers change with
// the lanes of docs/milestones/M6.7.md.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { newPlayer, say, sleep, startLab, TREE } from '../touch-check/lab/lab.mjs';
import { startPad } from './pad.mjs';

const { values: options } = parseArgs({
  options: {
    pad: { type: 'string', default: '13' },
    tree: { type: 'string', default: TREE },
    port: { type: 'string', default: '5870' },
    out: { type: 'string' },
    upright: { type: 'boolean', default: false },
  },
});
const port = Number(options.port);
if (options.out) mkdirSync(options.out, { recursive: true });

const pad = await startPad(options.pad, port + 3);
let lab = null;
const picture = (name) =>
  options.out && pad.picture(join(options.out, `${options.pad}-${name}.png`));
const page = () =>
  pad.js(`const { height, offsetTop, scale } = visualViewport;
    return { page: innerWidth + '×' + document.documentElement.clientHeight, seen: Math.round(height), pushed: Math.round(Math.max(offsetTop, scrollY)), zoom: +scale.toFixed(2),
      mode: document.documentElement.className, focus: document.activeElement.tagName }`);
const state = () =>
  pad.js(`const { view } = __ronnageRender; return { yaw: view.rig.currentYaw, x: view.self.x, z: view.self.z,
    marked: getSelection().type }`);
const compare = (a, b) =>
  `walked ${Math.hypot(a.x - b.x, a.z - b.z).toFixed(1)} m, turned ${(b.yaw - a.yaw).toFixed(2)}, selection ${b.marked}`;

try {
  lab = await startLab({ tree: options.tree, port, script: pad.probe });
  await pad.open(`${lab.base}/version.json?first`).catch(() => undefined);
  await pad.open(lab.base);
  if (!options.upright) await pad.turn('landscape');
  else await pad.turn('upright');
  const id = await pad.js(`return ${newPlayer().script}`);
  await lab.control(`return lab.prepare(${JSON.stringify(id)}, { x: 65, z: 121, level: 8 })`);
  await pad.open(`${lab.base}/?debug=render`);
  picture('title');
  await pad.tapOn('.title__menu button');
  await pad.tapOn('button', 'Vstoupit do světa');
  for (const started = Date.now(); ; await sleep(500)) {
    // The character is there before the loading screen goes, and that one takes the fingers.
    if (
      await pad.js(`return globalThis.__ronnageRender?.view?.self?.x > 0 &&
        document.elementFromPoint(innerWidth / 2, innerHeight * 0.66)?.tagName === 'CANVAS'`)
    )
      break;
    if (Date.now() - started > 120_000) throw new Error('no world');
  }
  await sleep(4000);
  const first = await page();
  say(`in the world: ${JSON.stringify(first)}`);
  picture('world');

  const [width, height] = first.page.split('×').map(Number);
  // Bare ground left below the character.
  const x = width * 0.42;
  const y = height * 0.66;
  let before = await state();
  const answer = async (what) => {
    await sleep(900);
    const after = await state();
    say(`${what}: ${compare(before, after)}`);
    before = after;
  };
  await pad.fingers([[0, x, y], [0.5, x + 110, y]], [[0, x + 80, y], [0.5, x + 190, y]]); // prettier-ignore
  await answer('two dragged fingers on the world');
  await pad.fingers([[0, x, y], [0.5, x + 110, y]]); // prettier-ignore
  await answer('one dragged finger');
  await pad.tap({ x, y }, 1.6);
  await answer('a finger that rests 1.6 s');

  const chat = await pad.at('.chat');
  if (chat) {
    const from = [chat.x, chat.y];
    await pad.fingers(
      [[0, from[0] - 20, from[1]], [0.5, from[0] - 100, from[1]]], // prettier-ignore
      [[0, from[0] + 20, from[1]], [0.5, from[0] + 100, from[1]]], // prettier-ignore
    );
    await sleep(900);
    say(`two fingers apart on the chat: ${JSON.stringify(await page())}`);
  }

  await pad.js(
    `window.__clicks = 0; document.querySelector('.action-bar').addEventListener('click', () => { __clicks++ }, true)`,
  );
  const slot = await pad.at('.action-slot');
  await pad.fingers([[0, x, y], [0.9, x, y]], [[0.3, slot.x, slot.y], [0.36, slot.x, slot.y]]); // prettier-ignore
  await answer(`a slot under a second finger, ${await pad.js('return __clicks')} clicks`);

  await pad.tapOn('.chat input');
  await sleep(1800);
  say(`writing in the chat: ${JSON.stringify(await page())}`);
  picture('keyboard');
  await pad.type('Ahoj\n');
  await sleep(1800);
  say(`sent: ${JSON.stringify(await page())}`);
  const errors = pad.hub.log().filter((line) => line.startsWith('ERROR'));
  say(errors.length > 0 ? `errors of the page:\n  ${errors.join('\n  ')}` : 'no error of the page');
} finally {
  await lab?.stop();
  await pad.stop();
}
