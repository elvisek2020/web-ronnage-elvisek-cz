// An iPad of the simulator without a window, with real Safari and injected fingers (docs/touch-tools.md). Needs Xcode
// with an iOS simulator and `xcodegen`. Points are CSS px of the page.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, openSync, readFileSync, rmSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sleep } from '../touch-check/lab/lab.mjs';
import { startHub } from './hub.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
/** Project and build of the driver: a minute the first time, then kept. */
const CACHE = join(homedir(), 'Library/Caches/ronnage-ipad-sim');
const DEVICES = {
  13: { name: 'iPad Pro 13-inch', short: 1032 },
  11: { name: 'iPad Pro 11-inch', short: 834 },
  mini: { name: 'iPad mini', short: 744 },
  phone: { name: 'iPhone 18 Pro Max', short: 440 },
  'phone-small': { name: 'iPhone 17e', short: 390 },
};
export const PAD_NAMES = Object.keys(DEVICES);
/** `UIDeviceOrientation`: upright, and on its side with the page like in the hand. */
const TURN = { upright: 1, landscape: 3 };

const simctl = (...args) =>
  execFileSync('xcrun', ['simctl', ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });

function deviceOf(kind) {
  const wanted = DEVICES[kind];
  if (!wanted) throw new Error(`there is ${PAD_NAMES.join(', ')}, not ${kind}`);
  const { devices } = JSON.parse(simctl('list', 'devices', 'available', '--json'));
  const found = Object.values(devices)
    .flat()
    .filter(({ name }) => name.startsWith(wanted.name))
    .at(-1);
  if (!found) throw new Error(`no simulator „${wanted.name}“: add it in Xcode`);
  return { ...found, short: wanted.short };
}

/** Builds the driver when its source is newer than the build. */
function buildDriver(udid) {
  const stamp = join(CACHE, 'built');
  const source = Math.max(
    ...['project.yml', 'UITests/Driver.m'].map((file) => statSync(join(HERE, file)).mtimeMs),
  );
  if (existsSync(stamp) && statSync(stamp).mtimeMs > source) return;
  rmSync(CACHE, { recursive: true, force: true });
  mkdirSync(CACHE, { recursive: true });
  execFileSync('xcodegen', [
    'generate',
    '--quiet',
    '--spec',
    join(HERE, 'project.yml'),
    '--project-root',
    HERE,
    '--project',
    CACHE,
  ]);
  const log = join(CACHE, 'build.log');
  const out = openSync(log, 'w');
  try {
    execFileSync('xcodebuild', ['build-for-testing', ...xcodeArgs(udid)], {
      stdio: ['ignore', out, out],
    });
  } catch {
    throw new Error(`the driver was not built, see ${log}`);
  }
  openSync(stamp, 'w');
}
const xcodeArgs = (udid) => [
  '-project',
  join(CACHE, 'Pad.xcodeproj'),
  '-scheme',
  'UITests',
  '-destination',
  `id=${udid}`,
  '-derivedDataPath',
  join(CACHE, 'build'),
];

/** Boots the iPad and its driver. `stop()` always: it shuts the simulator down again. */
export async function startPad(kind, port) {
  const { udid, short } = deviceOf(kind);
  const hub = await startHub(port);
  let driver = null;
  /** In the address of the page that is open now. */
  let mark = '';
  const stop = async () => {
    // Every run leaves a tab; an empty one does not play on in the background of the next run.
    if (mark !== '')
      await hub
        .script(mark, `setTimeout(() => { location.href = 'about:blank' }, 50)`, 3000)
        .then(() => sleep(500))
        .catch(() => undefined);
    await hub.command({ op: 'quit' }, 4000).catch(() => undefined);
    driver?.kill();
    hub.stop();
    try {
      simctl('shutdown', udid);
    } catch {
      // It is down already.
    }
  };
  try {
    buildDriver(udid);
    try {
      simctl('boot', udid);
    } catch (error) {
      if (!String(error.stderr).includes('Booted')) throw error;
    }
    simctl('bootstatus', udid, '-b');
    // The key that hides the keyboard switches this on for good, then only a small bar comes instead of the keyboard.
    simctl(
      'spawn',
      udid,
      'defaults',
      'write',
      'com.apple.keyboard.preferences',
      'AutomaticMinimizationEnabled',
      '-bool',
      'false',
    );
    const log = openSync(join(CACHE, 'driver.log'), 'w');
    driver = spawn(
      'xcodebuild',
      ['test-without-building', ...xcodeArgs(udid), '-only-testing:UITests/Driver/testDrive'],
      // xcodebuild gives what begins so to the test, without the prefix.
      { env: { ...process.env, TEST_RUNNER_HUB: hub.url }, stdio: ['ignore', log, log] },
    );
    await hub.command({ op: 'ready' }, 180_000);
  } catch (error) {
    await stop();
    throw error;
  }

  /** Upper edge of the page on the screen: the bars of Safari. */
  let top = 0;
  let landscape = true;
  const js = (body, ms) => hub.script(mark, body, ms);
  /** Point of the page -> point of the upright screen, as the event record wants it. */
  const native = ([seconds, x, y]) =>
    landscape ? [seconds, short - (y + top), x] : [seconds, x, y + top];
  const command = async (order) => {
    const answer = await hub.command(order);
    if (answer !== 'ok') throw new Error(`${order.op}: ${answer.slice(0, 300)}`);
  };

  const pad = {
    hub,
    js,
    stop,
    /** Address of the script the pages need (`startLab({ script })`). */
    probe: `${hub.url}/probe.js`,
    async turn(to) {
      landscape = to === 'landscape';
      await command({ op: 'turn', to: TURN[to] });
      await sleep(1500);
      await pad.measure();
    },
    /** Opens an address in Safari and waits for the page. */
    async open(url) {
      const old = mark;
      mark = `pad=${Date.now().toString(36)}`;
      const address = `${url}${url.includes('?') ? '&' : '?'}${mark}`;
      const inPlace =
        old !== '' &&
        (await hub
          .script(old, `setTimeout(() => { location.href = ${JSON.stringify(address)} }, 50)`, 5000)
          .then(
            () => true,
            () => false,
          ));
      if (!inPlace) simctl('openurl', udid, address);
      await js('return document.readyState', 60_000);
      await sleep(800);
      await pad.measure();
    },
    async measure() {
      if (mark === '') return;
      const height = await js('return document.documentElement.clientHeight');
      const [long, least] = [await js('return Math.max(screen.width, screen.height)'), short];
      top = (landscape ? least : long) - height;
    },
    /** Fingers on their ways: per finger `[[seconds, x, y], …]`, the last entry lifts it. */
    fingers: (...ways) => command({ op: 'fingers', ways: ways.map((way) => way.map(native)) }),
    tap: ({ x, y }, seconds = 0.06) => pad.fingers([[0, x, y], [seconds, x, y]]), // prettier-ignore
    /** What the software keyboard writes into the field that has the focus. */
    type: (text) => command({ op: 'type', text }),
    /** An element of the system by its label („Přidat na plochu“). */
    system: (label) => command({ op: 'tap', label }),
    home: () => command({ op: 'home' }),
    /** Middle and size of the first visible element with this text, null = there is none. */
    at: (selector, text = '') =>
      js(`for (const e of document.querySelectorAll(${JSON.stringify(selector)})) {
        const r = e.getBoundingClientRect();
        if (r.width > 0 && !e.disabled && (e.textContent + '|' + (e.getAttribute('aria-label') ?? '')).includes(${JSON.stringify(text)}))
          return { x: r.x + r.width / 2, y: r.y + r.height / 2, width: r.width, height: r.height };
      } return null;`),
    async tapOn(selector, text = '', ms = 30_000) {
      for (const started = Date.now(); Date.now() - started < ms; await sleep(300)) {
        const place = await pad.at(selector, text);
        if (!place) continue;
        await pad.tap(place);
        return place;
      }
      throw new Error(`nothing to tap: ${selector} ${text}`);
    },
    /** The whole screen, as one sees it. */
    picture: (file) => void simctl('io', udid, 'screenshot', '--type=png', file),
    driverLog: () => readFileSync(join(CACHE, 'driver.log'), 'utf8'),
  };
  return pad;
}
