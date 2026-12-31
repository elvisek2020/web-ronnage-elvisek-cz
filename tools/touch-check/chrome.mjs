// The Chrome installed on this computer, without a window, driven through its debugging port. No dependency.
// Fingers are real touch events of the browser (docs/touch-tools.md says what that cannot show: Safari).
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sleep } from './lab/lab.mjs';

const CHROME =
  process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
/** A folder that exists while one Chrome runs: several tools on one computer take turns (`CHROME_LOCK`). */
const LOCK = process.env.CHROME_LOCK;
const LOCK_WAIT_MS = 15 * 60_000;

const KEYS = {
  Escape: ['Escape', 27],
  Enter: ['Enter', 13, '\r'],
  Tab: ['Tab', 9],
  Space: [' ', 32, ' '],
};
const keyOf = (code) =>
  KEYS[code] ?? [code.at(-1).toLowerCase(), code.charCodeAt(code.length - 1), code.at(-1)];

async function takeLock() {
  if (!LOCK) return () => {};
  for (const started = Date.now(); ; await sleep(1000)) {
    try {
      mkdirSync(LOCK);
      return () => rmdirSync(LOCK);
    } catch (error) {
      if (error.code !== 'EEXIST' || Date.now() - started > LOCK_WAIT_MS) throw error;
    }
  }
}

/**
 * Runs `use(browser)` and always ends the browser. `browser.page(size)` = a page with cookies of its own. `flags` = what else
 * Chrome should be started with.
 */
export async function withChrome(use, flags = []) {
  const unlock = await takeLock();
  const profile = mkdtempSync(join(tmpdir(), 'ronnage-chrome-'));
  const child = spawn(
    CHROME,
    [
      '--headless=new',
      '--remote-debugging-port=0',
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--mute-audio',
      ...(process.platform === 'darwin' ? ['--use-angle=metal'] : []),
      '--enable-gpu',
      '--ignore-gpu-blocklist',
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding',
      '--disable-background-timer-throttling',
      ...flags,
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );
  const end = () => {
    child.kill();
    unlock();
  };
  // Also when the tool is stopped in the middle (`startLab` turns a signal into an exit).
  process.once('exit', end);
  try {
    const address = await new Promise((found, failed) => {
      let text = '';
      child.once('error', failed);
      child.stderr.on('data', (data) => {
        text += data;
        const match = /ws:\/\/\S+/u.exec(text);
        if (match) found(match[0]);
      });
    });
    return await use(await connect(address));
  } finally {
    process.off('exit', end);
    end();
    await sleep(400);
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

async function connect(address) {
  const socket = new WebSocket(address);
  await new Promise((open, failed) => {
    socket.onopen = open;
    socket.onerror = failed;
  });
  let last = 0;
  const waiting = new Map();
  const pages = new Map();
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.id) {
      waiting.get(message.id)?.(message);
      waiting.delete(message.id);
      return;
    }
    const errors = pages.get(message.sessionId);
    if (!errors) return;
    if (message.method === 'Runtime.exceptionThrown') {
      const { exception, text } = message.params.exceptionDetails;
      errors.push(String(exception?.description ?? text).slice(0, 600));
    }
    if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error')
      errors.push(message.params.args.map((arg) => arg.value ?? arg.description).join(' '));
  };
  const send = (method, params = {}, sessionId = undefined) =>
    new Promise((done, failed) => {
      const id = ++last;
      const timer = setTimeout(() => failed(new Error(`no answer to ${method}`)), 40_000);
      waiting.set(id, ({ error, result }) => {
        clearTimeout(timer);
        if (error) failed(new Error(`${method}: ${error.message}`));
        else done(result);
      });
      socket.send(JSON.stringify({ id, method, params, sessionId }));
    });

  return {
    /**
     * `scale` = points of the picture per point of the page, `script` = runs before the page does, `still` = asks for less motion,
     * `phone` = the page is on this phone (`PHONES` in phone.mjs).
     */
    async page({ width, height, touch, scale = 1, script = '', still = true, phone = null }) {
      const { browserContextId } = await send('Target.createBrowserContext');
      const { targetId } = await send('Target.createTarget', {
        url: 'about:blank',
        browserContextId,
      });
      const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
      const errors = [];
      pages.set(sessionId, errors);
      const call = (method, params) => send(method, params, sessionId);
      await call('Page.enable');
      await call('Runtime.enable');
      await call('Emulation.setDeviceMetricsOverride', {
        width,
        height,
        deviceScaleFactor: scale,
        // `mobile` would also change how the page reads its viewport; an iPad is a computer there.
        mobile: false,
        ...(phone && {
          screenWidth: width > height ? phone.screen[0] : Math.min(...phone.screen),
          screenHeight: width > height ? phone.screen[1] : Math.max(...phone.screen),
          screenOrientation:
            width > height
              ? { type: 'landscapePrimary', angle: 90 }
              : { type: 'portraitPrimary', angle: 0 },
        }),
      });
      if (phone) {
        const [top, right, bottom, left] = phone.safe;
        await call('Emulation.setSafeAreaInsetsOverride', {
          insets: { top, right, bottom, left },
        });
        const { userAgent, platform } = phone;
        await call('Emulation.setUserAgentOverride', { userAgent, platform });
      }
      await call('Emulation.setTouchEmulationEnabled', { enabled: touch, maxTouchPoints: 5 });
      await call('Emulation.setEmulatedMedia', {
        features: [
          { name: 'pointer', value: touch ? 'coarse' : 'fine' },
          { name: 'any-pointer', value: touch ? 'coarse' : 'fine' },
          { name: 'prefers-reduced-motion', value: still ? 'reduce' : 'no-preference' },
        ],
      });
      if (script) await call('Page.addScriptToEvaluateOnNewDocument', { source: script });
      return pageOf(call, errors, touch, () => send('Target.closeTarget', { targetId }));
    },
  };
}

function pageOf(call, errors, touch, close) {
  const js = async (expression) => {
    const { exceptionDetails, result } = await call('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (exceptionDetails) {
      const { exception, text } = exceptionDetails;
      throw new Error(`${exception?.description ?? text} in ${expression.slice(0, 160)}`);
    }
    return result.value;
  };
  const touches = (type, points) =>
    call('Input.dispatchTouchEvent', {
      type,
      touchPoints: points.map(([id, [x, y]]) => ({ id, x, y })),
    });
  const mouse = (type, { x, y }, clickCount) =>
    call('Input.dispatchMouseEvent', {
      type,
      x,
      y,
      clickCount,
      button: type === 'mouseMoved' ? 'none' : 'left',
      buttons: type === 'mousePressed' ? 1 : 0,
    });

  const page = {
    errors,
    js,
    call,
    close,
    goto: (url) => call('Page.navigate', { url }),
    async until(expression, what, ms = 30_000) {
      for (const started = Date.now(); Date.now() - started < ms; await sleep(60)) {
        const value = await js(expression).catch(() => null);
        if (value) return value;
      }
      throw new Error(`waited in vain for ${what}`);
    },
    /** Middle and size of the first visible element, null = there is none. `text` = what it has to say. */
    at: (selector, text = '') =>
      js(`(() => { for (const e of document.querySelectorAll(${JSON.stringify(selector)})) {
        const r = e.getBoundingClientRect();
        if (r.width > 0 && !e.disabled && getComputedStyle(e).visibility !== 'hidden' && (e.textContent + '|' + (e.getAttribute('aria-label') ?? '')).includes(${JSON.stringify(text)}))
          return { x: r.x + r.width / 2, y: r.y + r.height / 2, width: r.width, height: r.height };
      } return null; })()`),
    /**
     * Fingers on their ways: per finger `[[ms, x, y], …]`, down at the first point and up at the last one. They may
     * begin and end at different times.
     */
    async fingers(...ways) {
      const events = ways
        .flatMap((way, id) =>
          way.map(([ms, x, y], n) => ({
            ms,
            id,
            point: [x, y],
            type: n === 0 ? 'touchStart' : 'touchMove',
            last: n === way.length - 1,
          })),
        )
        .sort((a, b) => a.ms - b.ms);
      const down = new Map();
      const started = performance.now();
      for (const { ms, id, point, type, last } of events) {
        await sleep(Math.max(0, ms - (performance.now() - started)));
        down.set(id, point);
        await touches(type, [...down]);
        if (!last) continue;
        down.delete(id);
        // The points of a `touchEnd` are the fingers that are lifted.
        await touches('touchEnd', [[id, point]]);
      }
    },
    /** What the player of this page would do: a tap, or a click of the mouse. */
    async press({ x, y }) {
      if (touch) return page.fingers([[0, x, y], [50, x, y]]); // prettier-ignore
      await mouse('mouseMoved', { x, y }, 0);
      await mouse('mousePressed', { x, y }, 1);
      await mouse('mouseReleased', { x, y }, 1);
    },
    async pressOn(selector, text = '') {
      const place = await page
        .until(`!!(${page.probe(selector, text)})`, `${selector} ${text}`)
        .then(() => page.at(selector, text));
      await page.press(place);
      return place;
    },
    probe: (selector, text) =>
      `[...document.querySelectorAll(${JSON.stringify(selector)})].some((e) => e.getClientRects().length > 0 && !e.disabled && (e.textContent + '|' + (e.getAttribute('aria-label') ?? '')).includes(${JSON.stringify(text)}))`,
    async key(code) {
      const [key, windowsVirtualKeyCode, text] = keyOf(code);
      const event = { key, code, windowsVirtualKeyCode };
      await call('Input.dispatchKeyEvent', {
        type: text ? 'keyDown' : 'rawKeyDown',
        ...event,
        ...(text ? { text } : {}),
      });
      await call('Input.dispatchKeyEvent', { type: 'keyUp', ...event });
    },
    async picture(file) {
      const { data } = await call('Page.captureScreenshot', { format: 'png' });
      writeFileSync(file, Buffer.from(data, 'base64'));
    },
  };
  return page;
}
