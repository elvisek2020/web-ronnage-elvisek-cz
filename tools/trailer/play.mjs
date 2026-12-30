// Films a shot of the real game: the real client in a browser against the real server code on this computer, both gone at the
// end (docs/trailer-tools.md). Usage:
//   node tools/trailer/play.mjs --out <folder> --scene 12 [--takes 3] [--rate 0.5] [--look] [--tall]
// `--look` takes a few pictures instead of a film. `--rate` = speed of the game while it is filmed; the film runs at the full one.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { withChrome } from '../touch-check/chrome.mjs';
import { TREE, newPlayer, say, sleep, startLab } from '../touch-check/lab/lab.mjs';
import { RECORD_FLAGS, choose, onBeat, realWindow, record, smoothness } from './record.mjs';
import { SCENES } from './scenes.mjs';
import { even, pick, sheet, statsOf, stills } from './video.mjs';

const { values: given } = parseArgs({
  options: {
    out: { type: 'string' },
    scene: { type: 'string' },
    takes: { type: 'string', default: '1' },
    rate: { type: 'string', default: '0.5' },
    look: { type: 'boolean', default: false },
    tall: { type: 'boolean', default: false },
    port: { type: 'string', default: '28330' },
  },
});
const scene = SCENES[given.scene];
if (!scene || !given.out) throw new Error(`--out and --scene ${Object.keys(SCENES).join('|')}`);
const port = Number(given.port);
const rate = Number(given.rate);
const size = given.tall ? { width: 1080, height: 1920 } : { width: 1920, height: 1080 };
mkdirSync(given.out, { recursive: true });
/** The world, the words over it, the hands and the camera come to rest before the film starts (ms of the game). */
const REST_MS = 6000;
/** … and the browser takes a moment until its pictures come evenly. */
const START_MS = 1500;
/** The film begins this long after the first key: a game in which nothing happens draws only half of the pictures (`features/calm`). */
const LEAD_MS = 250;
/** What one hears in a fight. */
const HEARD = [
  ...[
    'combat.attack_resolved',
    'skills.cast_started',
    'skills.cast_ended',
    'skills.used',
    'skills.hit',
  ],
  ...['marks.laid', 'marks.struck'],
];
const SLOW = readFileSync(new URL('slow.js', import.meta.url), 'utf8');

const { hour, weather, biome, sea = '' } = scene.sky;
const from = Date.now();
Object.assign(process.env, {
  TRAILER_RATE: String(rate),
  TRAILER_FROM: String(from),
  WORLD_CLOCK_OFFSET_S: execFileSync(
    process.execPath,
    [
      ...['--import', `${TREE}/apps/server/node_modules/tsx/dist/loader.mjs`],
      ...[`${TREE}/tools/trailer/sky.mjs`, TREE, String(hour), weather, biome, sea],
    ],
    { cwd: TREE, encoding: 'utf8' },
  ),
});
/** The game of the take that is being filmed: every take has a world of its own, or the wolves of the last one would be dead. */
let lab;
/** Milliseconds of the game. */
const wait = (ms) => sleep(ms / rate);

const KEYS = { Tab: ['Tab', 9], Space: [' ', 32], ShiftLeft: ['Shift', 16] };
/** Of a friend one needs only the body: a small picture of low quality leaves the graphics card to the film. */
const FRIEND = { size: { width: 640, height: 360 }, quality: 'low' };
/** A shot without the words and the bars of the game. */
const NO_HUD = `(() => { const style = document.createElement('style');
  style.textContent = '#hud, .labels { opacity: 0 !important }'; document.head.append(style); })()`;
/** Keys of a page the way a hand presses them. */
function handsOf(page) {
  const event = (type, code) => {
    const [key, windowsVirtualKeyCode] = KEYS[code] ?? [
      code.at(-1).toLowerCase(),
      code.charCodeAt(code.length - 1),
    ];
    return page.call('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode });
  };
  const down = (code) => event('rawKeyDown', code);
  const up = (code) => event('keyUp', code);
  const hold = async (code, ms) => {
    await down(code);
    await wait(ms);
    await up(code);
  };
  return { down, up, hold, press: (code) => hold(code, 70), wait };
}

/** One character in the world, dressed, at its place, nothing on the screen that is not the game itself. */
async function enter(browser, hero, { size: view = size, quality = 'high' } = {}) {
  const page = await browser.page({
    ...{ ...view, touch: false, still: false },
    script: `__trailerRate = ${rate}; __trailerFrom = ${from}; ${SLOW}`,
  });
  // What the style sheets move has a clock of its own.
  await page.call('Animation.enable');
  await page.call('Animation.setPlaybackRate', { playbackRate: rate });
  await page.goto(`${lab.base}/version.json`);
  if (view === size) await realWindow(page, size);
  const player = newPlayer({ name: hero.name, classId: hero.classId });
  const id = JSON.stringify(await page.js(player.script));
  const { at, level, wears, carries: things } = hero;
  await lab.control(
    `return lab.prepare(${id}, ${JSON.stringify({ ...at, level, wears, things })})`,
  );
  if (hero.before) await hero.before(lab, id);
  const store = (key, value) =>
    page.js(`localStorage.setItem(${key}, ${JSON.stringify(JSON.stringify(value))})`);
  await store("'ronnage.settings.v1'", {
    ...{ version: 8, graphics: { quality } },
    // The film decides where the camera looks.
    ...{ camera: { autoFollow: false }, interface: { showStatus: false } },
    ...scene.settings,
  });
  // A big empty chat and the first steps say nothing in a film.
  await store("'ronnage.chat.v1'", { version: 1, collapsed: true });
  const version = await lab.control('return lab.content.tutorial.version');
  await store(`'ronnage.tutorial.v1.' + ${id}`, { version, done: [], dismissed: true });
  await page.goto(`${lab.base}/?debug=render`);
  await page.pressOn('.title__menu button');
  await page.pressOn('button', 'Vstoupit do světa');
  await page.until(
    `globalThis.__ronnageRender?.view?.self?.x > 0 && !document.querySelector('.loading-screen')`,
    'the world',
    90_000,
  );
  const entity = await lab.control('return [...(await lab.room()).byEntity.keys()].at(-1)');
  return { page, entity, hands: handsOf(page) };
}

async function pictures(page, world, name) {
  const started = Date.now();
  const playing = scene.play(world);
  const files = [];
  for (let n = 0; n < 6; n++) {
    await sleep(Math.max(0, (n * scene.seconds * 1000) / 6 / rate - (Date.now() - started)));
    files.push(join(given.out, `${name}-${n}.png`));
    await page.picture(files.at(-1));
  }
  await playing;
  sheet(join(given.out, `${name}-look.jpg`), given.tall ? 6 : 2, given.tall ? 360 : 960, files);
}

async function film(page, world, name) {
  const { seconds } = scene;
  const path = (end) => join(given.out, `${name}${end}`);
  const camera = await record(page, { ...size, rate, port: port + 9 });
  await wait(START_MS);
  await lab.control(`return lab.listen(${JSON.stringify(HEARD)})`);
  const date = await camera.date();
  const started = Date.now();
  const first = (await camera.now()) + LEAD_MS;
  await scene.play(world);
  await sleep(Math.max(0, (LEAD_MS + seconds * 1000) / rate - (Date.now() - started)));
  const heard = await lab.control('return lab.listen()');
  const drawn = await camera.stop(path('-raw.mov'));
  const raw = statsOf(path('-raw.mov'));
  const step = 1000 / 60;
  const count = Math.round(seconds * 60);
  const chosenOf = (times) => choose(times, { start: onBeat(times, step, first), step, count });
  const chosen = chosenOf(raw.times);
  const report = {
    size: [raw.width, raw.height],
    ...smoothness(chosen),
    missedByGame: smoothness(chosenOf(drawn)).missing,
  };
  // What happened when, in seconds of the film: `cut.mjs` puts the sounds of the game there.
  const events = heard.map(([ms, type, event]) => ({
    ...{ at: (ms - date - raw.times[chosen[0]]) / 1000, type, event },
    own: world.entity,
  }));
  writeFileSync(path('.json'), JSON.stringify({ report, events, chosen, drawn, times: raw.times }));
  pick(path('-raw.mov'), path('.mov'), chosen);
  rmSync(path('-raw.mov'));
  even(path('.mov'), path('-nahled.mp4'), { codec: 'h264', mbit: 16, from: 0, to: seconds });
  const times = Array.from({ length: 12 }, (_, n) => (n * (seconds - 0.1)) / 11);
  stills(path('.mov'), path('-list.jpg'), 4, 640, times);
  say(`${name}: ${JSON.stringify(report)}`);
}

async function take(browser, name) {
  // Friends first: „the last one who came" is the hero of the film.
  const friends = [];
  for (const friend of scene.friends ?? []) friends.push(await enter(browser, friend, FRIEND));
  const { page, entity, hands } = await enter(browser, scene.hero);
  if (scene.clear) await lab.control(`return lab.clear(${JSON.stringify(scene.clear)})`);
  if (friends.length > 0) {
    // One card after the other: a card that waits may be the only one.
    for (const friend of friends) {
      await lab.control(`return lab.together([${entity}, ${friend.entity}])`);
      await wait(1500);
      await friend.page.pressOn('.party-card button');
      await wait(700);
    }
  }
  const { look, tilt, dist } = { ...scene.camera, ...(given.tall && scene.tall) };
  await page.js(`__ronnageRender.view.rig.setView(${look}, ${tilt}, ${dist})`);
  // On a phone the words of the game would be too small to read.
  if (scene.hud === false || given.tall) await page.js(NO_HUD);
  const world = { ...hands, page, lab, entity, friends, ask: (body) => lab.control(body) };
  if (scene.ready) await scene.ready(world);
  await wait(scene.rest ?? REST_MS);
  // Just before the film starts: they do not stand where they are told for long.
  for (const [kind, places] of scene.creatures ?? [])
    await lab.control(`return lab.settle(${JSON.stringify(kind)}, ${JSON.stringify(places)})`);
  await (given.look ? pictures : film)(page, world, name);
  for (const error of [page, ...friends.map((friend) => friend.page)].flatMap(
    ({ errors }) => errors,
  ))
    say(`error: ${error}`);
  for (const friend of friends) await friend.page.close();
  await page.close();
}

await withChrome(async (browser) => {
  const takes = given.look ? 1 : Number(given.takes);
  for (let n = 0; n < takes; n++) {
    lab = await startLab({ port, before: [`${TREE}/tools/trailer/slow.js`] });
    try {
      await take(browser, `${given.scene}${'abcdefgh'[n]}`);
    } finally {
      await lab.stop();
    }
  }
}, RECORD_FLAGS);
process.exit(0);
