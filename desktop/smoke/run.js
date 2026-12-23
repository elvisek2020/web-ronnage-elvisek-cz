/**
 * Smoke test of the packaged development build against a throwaway server on this computer
 * (docs/modules/desktop.md, "Zkouška v běhu"). Never against production. The window stays inactive,
 * so copy and paste are called directly; the edit menu itself needs a person (or a frontmost app).
 *
 *   RONNAGE_SMOKE_APP      executable of the packaged development build
 *   RONNAGE_DESKTOP_URL    the throwaway stack (loopback)
 *   RONNAGE_SMOKE_STACK    script with `client` (start) and `stop-client`, `server`, `stop-server`
 *   RONNAGE_SMOKE_METRICS  /metrics of the throwaway server
 *   RONNAGE_SMOKE_DIR      folder for the profile and the screenshots
 *   RONNAGE_SMOKE_FULL_SCREEN   0 = do not take over the screen
 *   RONNAGE_E2E_EMAIL, RONNAGE_E2E_PASSWORD   test account with a character
 */
/* eslint-disable no-console -- a command line tool */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { createServer as createSecureServer } from 'node:https';
import { join } from 'node:path';
import { AppDriver, sleep } from './driver.js';

const need = (/** @type {string} */ name) => {
  const value = process.env[name];
  if (!value) throw new Error(`set ${name}`);
  return value;
};
const command = need('RONNAGE_SMOKE_APP');
const url = need('RONNAGE_DESKTOP_URL');
const stack = (/** @type {string} */ action) =>
  execFileSync(need('RONNAGE_SMOKE_STACK'), [action], { stdio: 'ignore' });
const folder = need('RONNAGE_SMOKE_DIR');
const profile = join(folder, 'profile');
const shot = (/** @type {string} */ name) => join(folder, `${name}.png`);
const email = need('RONNAGE_E2E_EMAIL');
const password = need('RONNAGE_E2E_PASSWORD');

const SOUND = `document.querySelector('[data-sound]')?.dataset.sound`;
const IN_WORLD = `document.querySelector('[data-testid="hud-menu-button"]')?.checkVisibility()
  && !document.querySelector('.world-loading__percent')?.checkVisibility()`;
const button = (/** @type {string} */ text) =>
  `[...document.querySelectorAll('button')].find((b) => b.textContent.includes(${JSON.stringify(text)}))`;

/** @param {string} name @param {() => Promise<unknown>} run */
async function step(name, run) {
  const from = performance.now();
  const note = await run();
  console.log(`ok   ${name} (${Math.round(performance.now() - from)} ms)${note ? ` ${note}` : ''}`);
}

async function launch(env = {}, /** @type {string[]} */ args = []) {
  const app = await new AppDriver({
    command,
    args,
    port: 9341,
    env: {
      RONNAGE_DESKTOP_URL: url,
      RONNAGE_DESKTOP_PROFILE: profile,
      RONNAGE_DESKTOP_INACTIVE: '1',
      ...env,
    },
  }).connect(profile);
  // Native dialogs and the system browser would wait for a person; record them instead.
  await app.main(`
    globalThis.asked = []; globalThis.answer = 1; globalThis.external = []; globalThis.popups = [];
    electron.Menu.prototype.popup = function () { popups.push(this.items.map((i) => i.label)); };
    electron.dialog.showMessageBox = async (...args) => {
      asked.push(args.at(-1)); return { response: answer };
    };
    electron.shell.openExternal = async (target) => { external.push(target); };`);
  return app;
}

/** @param {AppDriver} app @param {string} reason */
const shellPage = (app, reason) =>
  app.until(`document.body?.dataset.reason === '${reason}' && document.title === 'RonnAge'`);

const quit = async (/** @type {AppDriver} */ app) => {
  await app.main(`setTimeout(() => electron.app.quit(), 50);`);
  assert.equal(await app.waitExit(), 0);
};

const online = async () => {
  const text = await (await fetch(need('RONNAGE_SMOKE_METRICS'))).text();
  const match = /^ronnage_ccu (\d+)/m.exec(text);
  assert.ok(match, 'metric of connected players');
  return Number(match[1]);
};

/** Behind a locked screen macOS neither enters the full screen nor activates an app. */
const screenLocked = () =>
  process.platform === 'darwin' &&
  /CGSSessionScreenIsLocked"?\s*=\s*(Yes|1)/.test(
    execFileSync('ioreg', ['-n', 'Root', '-d1', '-w0'], { encoding: 'utf8' }),
  );

rmSync(profile, { recursive: true, force: true });
stack('server'); // counts connections from zero
const clipboardBefore = execFileSync('pbpaste', { encoding: 'utf8' });
let app = await launch();
try {
  await step('title screen, sound on without a click', async () => {
    await app.until(`${SOUND} === 'on'`);
    assert.equal(await app.main('return win.getTitle()'), 'RonnAge (vývoj)');
    await sleep(700);
    await app.screenshot(shot('01-title'));
  });

  await step('login with a pasted e-mail', async () => {
    await app.page(`${button('Hrát')}.click()`);
    await app.until(`document.querySelector('input[name=email]')`);
    await app.page(`document.querySelector('input[name=email]').focus()`);
    await app.main(`await electron.clipboard.writeText(${JSON.stringify(email)});
      wc.paste();`);
    await app.until(`document.querySelector('input[name=email]').value === '${email}'`);
    await app.page(`document.querySelector('input[name=password]').focus()`);
    await app.main(`await wc.insertText(${JSON.stringify(password)}); key('Enter');`);
    await app.until(`document.querySelector('[data-testid="lobby-enter"]')`);
    await app.screenshot(shot('02-lobby'));
  });

  await step('the right button offers editing in a text field only', async () => {
    const press = async (/** @type {string} */ target) => {
      const [x, y] = await app.page(`(() => { const r = ${target}.getBoundingClientRect();
        return [Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2)]; })()`);
      await app.main(`for (const type of ['mouseDown', 'mouseUp']) {
        wc.sendInputEvent({ type, x: ${x}, y: ${y}, button: 'right', clickCount: 1 }); }`);
      await sleep(400);
      return app.main('return popups.splice(0)');
    };
    await app.page(`document.body.insertAdjacentHTML('beforeend',
      '<input id="smoke-field" style="position:fixed;top:0;left:0;z-index:99999" value="x">'); 1`);
    assert.deepEqual(await press(`document.getElementById('smoke-field')`), [
      ['Vyjmout', 'Kopírovat', 'Vložit', '', 'Vybrat vše'],
    ]);
    await app.page(`document.getElementById('smoke-field').remove()`);
    assert.deepEqual(await press(`document.querySelector('[data-testid="lobby-enter"]')`), []);
  });

  await step('into the world', async () => {
    await app.page(`document.querySelector('[data-testid="lobby-enter"]').click()`);
    await app.until(IN_WORLD, 40_000);
    await sleep(3_000);
    await app.screenshot(shot('03-world'));
    assert.equal(await online(), 1);
    const memory = await app.main(`return Math.round(
      electron.app.getAppMetrics().reduce((sum, p) => sum + p.memory.workingSetSize, 0) / 1024);`);
    return `sound: ${await app.page(SOUND)}, memory: ${memory} MB`;
  });

  await step('chat: write, copy, paste, send', async () => {
    const input = `document.querySelector('.chat__input')`;
    await app.main(`key('Enter');`);
    await app.until(`document.activeElement === ${input}`);
    await app.main(`await wc.insertText('Žluťoučký kůň'); wc.selectAll();`);
    await sleep(200);
    await app.main(`wc.copy();`);
    await sleep(300);
    assert.equal(await app.main('return electron.clipboard.readText()'), 'Žluťoučký kůň');
    await app.main(`key('Right');`);
    await sleep(200);
    await app.main(`wc.paste();`);
    await app.until(`${input}.value === 'Žluťoučký kůňŽluťoučký kůň'`);
    await app.main(`key('Enter');`);
    await app.until(
      `[...document.querySelectorAll('.chat__line--own')].some((l) => l.textContent.includes('kůňŽluť'))`,
    );
    await app.screenshot(shot('04-chat'));
    await app.page(`${input}.blur()`);
  });

  await step('keys of a browser do nothing', async () => {
    await app.page(`window.marker = 1`);
    await app.main(`for (const [code, modifiers] of [['w', ['meta']], ['r', ['meta']],
      ['w', ['control']], ['r', ['control']], ['F5', []], ['r', ['meta', 'shift']],
      ['+', ['meta']], ['-', ['meta']], ['=', ['control']], ['[', ['meta']], ['Left', ['alt']]]) {
        key(code, modifiers);
      }
      wc.sendInputEvent({ type: 'mouseWheel', x: 400, y: 400, deltaY: 120, modifiers: ['control'] });`);
    await sleep(500);
    assert.equal(await app.page('window.marker'), 1);
    assert.equal(await app.main('return wc.getZoomFactor()'), 1);
    assert.equal(await app.page('devicePixelRatio === Math.round(devicePixelRatio)'), true);
    assert.equal(await online(), 1);
  });

  await step('full screen by the menu, by F11 and by the page', async () => {
    if (screenLocked()) return 'SKIPPED: the screen is locked';
    if (process.env.RONNAGE_SMOKE_FULL_SCREEN === '0') return 'SKIPPED: somebody uses the screen';
    const full = () => app.main('return win.isFullScreen()');
    const until = async (/** @type {boolean} */ wanted) => {
      for (let i = 0; (await full()) !== wanted; i += 1) {
        if (i > 50) throw new Error(`full screen is not ${wanted}`);
        await sleep(100);
      }
      await sleep(900); // the animation of macOS
    };
    await app.main(`menu('Zobrazení', 'Celá obrazovka').click(undefined, win, wc);`);
    await until(true);
    await app.screenshot(shot('05-fullscreen'));
    await app.main(`menu('Zobrazení', 'Celá obrazovka (F11)').click(undefined, win, wc);`);
    await until(false);
    await app.main(
      `await wc.executeJavaScript('document.documentElement.requestFullscreen()', true);`,
    );
    await until(true);
    assert.equal(await app.page('document.fullscreenElement !== null'), true);
    // With this the game may keep Esc for itself (macOS and Windows, not Safari).
    assert.equal(
      await app.page(`navigator.keyboard.lock(['Escape']).then(() => 'yes', (e) => e.message)`),
      'yes',
    );
    await app.main(`menu('Zobrazení', 'Celá obrazovka').click(undefined, win, wc);`);
    await until(false);
    await app.until('document.fullscreenElement === null', 2_000);
    // Left by the system (the green button of macOS), not by our menu.
    await app.main(
      `await wc.executeJavaScript('document.documentElement.requestFullscreen()', true);`,
    );
    await until(true);
    await app.main('win.setFullScreen(false);');
    await until(false);
    await app.until('document.fullscreenElement === null', 2_000);
  });

  await step('security: links, windows, requests, permissions', async () => {
    const page = (/** @type {string} */ code) =>
      app.main(`return wc.executeJavaScript(${JSON.stringify(code)}, true);`);
    await page(`location.href = 'https://www.elvisek.cz/'; 1`);
    await sleep(1_200);
    await page(`window.open('https://www.elvisek.cz/x'); 1`);
    await page(`location.href = 'http://example.com/'; 1`);
    await page(`window.open('file:///etc/passwd'); location.href = 'file:///etc/passwd'; 1`);
    await sleep(300);
    assert.deepEqual(await app.main('return external'), [
      'https://www.elvisek.cz/',
      'https://www.elvisek.cz/x',
    ]);
    assert.equal(await app.main('return electron.BrowserWindow.getAllWindows().length'), 1);
    assert.equal(await app.page('window.marker'), 1);
    await app.main('wc.focus();'); // a page writes to the clipboard only with the focus
    await app.until('document.hasFocus()', 2_000);
    const state = await page(`(async () => ({
      node: [typeof process, typeof require, typeof module],
      camera: await navigator.mediaDevices?.getUserMedia({ video: true }).then(() => 'yes', (e) => e.name),
      place: await new Promise((done) => navigator.geolocation.getCurrentPosition(() => done('yes'), (e) => done(e.code))),
      notify: await Notification.requestPermission(),
      read: await navigator.clipboard.readText().then(() => 'yes', (e) => e.name),
      write: await navigator.clipboard.writeText('RonnAge').then(() => 'yes', (e) => e.name),
      fetch: await fetch('https://www.elvisek.cz/').then(() => 'yes', (e) => e.name),
      webrtc: await (async () => {
        const peer = new RTCPeerConnection({ iceServers: [{ urls: 'stun:127.0.0.1:9' }] });
        const found = [];
        peer.onicecandidate = ({ candidate }) => candidate && found.push(candidate.candidate);
        peer.createDataChannel('x');
        await peer.setLocalDescription(await peer.createOffer());
        await new Promise((done) => setTimeout(done, 1500));
        return found.length;
      })().catch((e) => e.name),
    }))()`);
    assert.deepEqual(state, {
      node: ['undefined', 'undefined', 'undefined'],
      camera: 'NotAllowedError',
      place: 1,
      notify: 'denied',
      read: 'NotAllowedError',
      write: 'yes',
      fetch: 'TypeError',
      webrtc: 0,
    });
  });

  await step('closing in the world asks first', async () => {
    await sleep(1_200);
    await app.main('win.close();');
    await sleep(500);
    const [question] = await app.main('return asked');
    assert.equal(question.message, 'Ukončit hru?');
    assert.equal(await app.main('return win.isDestroyed()'), false);
    assert.equal(await app.page('window.marker'), 1);
  });

  await step('the game server stops and returns: the game handles it itself', async () => {
    stack('stop-server');
    await sleep(3_000);
    assert.equal(await app.page('window.marker'), 1);
    await app.screenshot(shot('06-server-down'));
    stack('server');
    await app.until(IN_WORLD, 40_000);
    for (let i = 0; (await online()) !== 1; i += 1) {
      if (i > 60) throw new Error('the character did not return');
      await sleep(500);
    }
    assert.equal(await app.page('window.marker'), 1);
  });

  await step('a crashed renderer returns by itself, still logged in', async () => {
    await app.main('wc.forcefullyCrashRenderer();');
    await shellPage(app, 'crash');
    await sleep(400);
    await app.screenshot(shot('07-crash'));
    await app.until(button('Pokračovat'));
    assert.equal(await app.page(SOUND).then(() => app.until(`${SOUND} === 'on'`)), true);
  });

  await step('the web is down: own page, then back by itself', async () => {
    stack('stop-client');
    await app.main(`menu('Zobrazení', 'Načíst hru znovu').click(undefined, win, wc);`);
    await shellPage(app, 'server');
    await sleep(400);
    await app.screenshot(shot('08-server'));
    const proxy = createServer((_request, response) => {
      response.writeHead(502, { 'content-type': 'text/html' }).end('<h1>502 Bad Gateway</h1>');
    });
    await new Promise((done) =>
      proxy.listen(Number(new URL(url).port), '127.0.0.1', () => done(null)),
    );
    await shellPage(app, 'maintenance');
    await sleep(400);
    await app.screenshot(shot('09-maintenance'));
    await app.page(`window.kept = 1; document.getElementById('retry').click()`);
    const label = `document.getElementById('retry').textContent`;
    assert.equal(await app.page(label), 'Zkouším…');
    await app.screenshot(shot('09-maintenance-trying'));
    await app.until(`${label} === 'Zkusit znovu'`, 3_000);
    assert.match(await app.page(`document.getElementById('auto').textContent`), /^Zatím to nejde/);
    assert.equal(await app.page('document.body.dataset.reason + window.kept'), 'maintenance1');
    proxy.closeAllConnections();
    await new Promise((done) => proxy.close(done));
    stack('client');
    await app.until(button('Pokračovat'), 40_000);
  });

  await step('the page comes, its program does not', async () => {
    const html = await (await fetch(url)).text();
    stack('stop-client');
    const server = createServer((request, response) => {
      if (request.url === '/') response.writeHead(200, { 'content-type': 'text/html' }).end(html);
      else response.writeHead(404).end();
    });
    await new Promise((done) =>
      server.listen(Number(new URL(url).port), '127.0.0.1', () => done(null)),
    );
    await app.main(`menu('Zobrazení', 'Načíst hru znovu').click(undefined, win, wc);`);
    await shellPage(app, 'server');
    assert.equal(await app.page(`document.getElementById('code').textContent`), 'HTTP 404');
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
    stack('client');
    await app.until(button('Pokračovat'), 40_000);
  });

  await step('no network: own page, then back by itself', async () => {
    // The network of the computer stays on; only the answers the app gets are changed.
    stack('stop-client');
    await app.main(`globalThis.isOnline = electron.net.isOnline;
      electron.net.isOnline = () => false;
      menu('Zobrazení', 'Načíst hru znovu').click(undefined, win, wc);`);
    await shellPage(app, 'offline');
    await sleep(400);
    await app.screenshot(shot('10-offline'));
    await app.main('electron.net.isOnline = isOnline;');
    stack('client');
    await app.until(button('Pokračovat'), 40_000);
  });

  await step('diagnostics', async () => {
    await app.main(`menu('Nápověda', 'Kopírovat diagnostiku').click(undefined, win, wc);`);
    await sleep(1_000);
    const text = await app.main('return electron.clipboard.readText()');
    assert.match(text, /Hra: \d{8}\.\d{4}/);
    assert.ok(!text.includes(email));
    assert.equal(await app.main('return asked.at(-1).message'), 'Diagnostika je ve schránce');
    return `\n${text.replace(/^/gm, '       ')}`;
  });

  await step('second start: login, place and size are kept', async () => {
    await app.main(`win.setBounds({ x: 120, y: 120, width: 1300, height: 800 });`);
    await sleep(800);
    await quit(app);
    app = await launch();
    await app.until(button('Pokračovat'));
    await app.until(`${SOUND} === 'on'`);
    assert.deepEqual(await app.main('return win.getBounds()'), {
      x: 120,
      y: 120,
      width: 1300,
      height: 800,
    });
    await app.screenshot(shot('11-second-start'));
  });

  await step('full screen is kept too', async () => {
    if (screenLocked() || process.env.RONNAGE_SMOKE_FULL_SCREEN === '0') return 'SKIPPED';
    await app.main('win.setFullScreen(true);');
    await sleep(2_500);
    await quit(app);
    app = await launch();
    await sleep(2_500);
    assert.equal(await app.main('return win.isFullScreen()'), true);
    // The page did not ask for it, so only its size tells; its own "off" ends it.
    await app.until(button('Pokračovat'));
    assert.deepEqual(
      await app.page(
        `[document.fullscreenElement, innerWidth === screen.width && innerHeight === screen.height]`,
      ),
      [null, true],
    );
    await app.main(
      `await wc.executeJavaScript('document.documentElement.requestFullscreen()', true);`,
    );
    await sleep(500);
    await app.page('document.exitFullscreen()');
    await sleep(2_000);
    assert.equal(await app.main('return win.isFullScreen()'), false);
    assert.equal((await app.main('return win.getBounds()')).width, 1300);
  });

  await step('one instance only', async () => {
    const second = new AppDriver({
      command,
      port: 9342,
      env: { RONNAGE_DESKTOP_URL: url, RONNAGE_DESKTOP_PROFILE: profile },
    });
    assert.equal(await second.waitExit(), 0);
    assert.equal(await app.main('return electron.BrowserWindow.getAllWindows().length'), 1);
  });

  await step('leaving the world by a confirmed quit says goodbye to the server', async () => {
    await app.page(`${button('Pokračovat')}.click()`);
    await app.until(`document.querySelector('[data-testid="lobby-enter"]')`);
    await app.page(`document.querySelector('[data-testid="lobby-enter"]').click()`);
    await app.until(IN_WORLD, 40_000);
    await sleep(2_500);
    assert.equal(await online(), 1);
    await app.main('answer = 0;');
    await quit(app);
    await sleep(1_500); // far less than the 20 s the server waits for a lost connection
    assert.equal(await online(), 0);
  });

  await step('unknown address', async () => {
    app = await launch({ RONNAGE_DESKTOP_URL: '' }, ['--host-resolver-rules=MAP * ~NOTFOUND']);
    await shellPage(app, 'dns');
    await sleep(400);
    await app.screenshot(shot('12-dns'));
    await quit(app);
  });
  await step('a certificate nobody signed is refused', async () => {
    const [key, cert] = ['key.pem', 'cert.pem'].map((name) => join(folder, name));
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-days',
        '1',
        '-subj',
        '/CN=localhost',
      ].concat(['-keyout', key, '-out', cert]),
      { stdio: 'ignore' },
    );
    let requests = 0;
    const server = createSecureServer(
      { key: readFileSync(key), cert: readFileSync(cert) },
      (_request, response) => {
        requests += 1;
        response.end('<title>x</title>');
      },
    );
    await new Promise((done) => server.listen(0, '127.0.0.1', () => done(null)));
    const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
    app = await launch({ RONNAGE_DESKTOP_URL: `https://localhost:${port}` });
    await shellPage(app, 'certificate');
    await sleep(400);
    await app.screenshot(shot('13-certificate'));
    assert.equal(requests, 0);
    await quit(app);
    server.close();
  });
  console.log('smoke: OK');
} catch (error) {
  console.log('FAILED', error);
  await app.screenshot(shot('failed')).catch(() => {});
  console.log(
    app.output
      .split('\n')
      .filter((line) => !/mailbox|sandbox_ext/.test(line))
      .slice(-15)
      .join('\n'),
  );
  process.exitCode = 1;
} finally {
  app.kill();
  execFileSync('pbcopy', { input: clipboardBefore });
}
process.exit();
