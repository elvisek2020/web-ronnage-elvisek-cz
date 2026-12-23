/**
 * Drives a development build from outside (node only, no dependencies): starts it with the Node.js
 * inspector on a loopback port and evaluates code in its main process. A release build ignores
 * `--inspect` (fuse) and refuses to start with it, so this works on development builds only.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, readlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const sleep = (/** @type {number} */ ms) => new Promise((done) => setTimeout(done, ms));

const PRELUDE = `
  const electron = process.getBuiltinModule('module')
    .createRequire(process.resourcesPath + '/')('electron');
  const win = electron.BrowserWindow.getAllWindows()[0];
  const wc = win?.webContents;
  const menu = (...path) => path.reduce(
    (items, label) => (Array.isArray(items) ? items : items.submenu.items).find((i) => i.label === label),
    electron.Menu.getApplicationMenu().items);
  const key = (keyCode, modifiers = []) => {
    wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
    if ((keyCode.length === 1 || keyCode === 'Enter') && !modifiers.length) wc.sendInputEvent({ type: 'char', keyCode });
    wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
  };
  const click = (x, y) => {
    wc.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
    wc.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
  };
`;

export class AppDriver {
  /** @param {{ command: string, args?: string[], env?: Record<string, string>, port: number }} options */
  constructor({ command, args = [], env = {}, port }) {
    this.port = port;
    this.startedAt = performance.now();
    this.output = '';
    this.child = spawn(command, [`--inspect=127.0.0.1:${port}`, ...args], {
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    this.child.stdout.on('data', (data) => (this.output += data));
    this.child.stderr.on('data', (data) => (this.output += data));
    this.exited = new Promise((done) => this.child.on('exit', (code) => done(code)));
    this.nextId = 1;
    /** @type {Map<number, (message: any) => void>} */
    this.waiting = new Map();
  }

  /** @param {string} profile folder of RONNAGE_DESKTOP_PROFILE */
  async connect(profile) {
    // Asking for Electron before it has started would leave an empty module in its cache. The app
    // takes the instance lock (a link named by the process) once its own code runs.
    const running = () => {
      try {
        return readlinkSync(join(profile, 'SingletonLock')).endsWith(`-${this.child.pid}`);
      } catch {
        return false;
      }
    };
    for (let i = 0; !running(); i += 1) {
      if (i > 400) throw new Error(`not started: ${this.output}`);
      await sleep(25);
    }
    let target;
    for (let i = 0; i < 100 && !target; i += 1) {
      target = await fetch(`http://127.0.0.1:${this.port}/json`)
        .then(async (response) => (await response.json())[0])
        .catch(() => null);
      if (!target) await sleep(50);
    }
    if (!target) throw new Error(`no inspector: ${this.output}`);
    this.socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((done, failed) => {
      this.socket?.addEventListener('open', done);
      this.socket?.addEventListener('error', failed);
    });
    this.socket.addEventListener('message', ({ data }) => {
      const message = JSON.parse(String(data));
      this.waiting.get(message.id)?.(message);
      this.waiting.delete(message.id);
    });
    for (let i = 0; !(await this.main('return Boolean(win);').catch(() => false)); i += 1) {
      if (i > 200) throw new Error(`no window: ${this.output}`);
      await sleep(50);
    }
    return this;
  }

  /** Runs `code` (an async function body) in the main process; see PRELUDE for the helpers. */
  async main(/** @type {string} */ code) {
    const id = this.nextId++;
    const answer = new Promise((done) => this.waiting.set(id, done));
    this.socket?.send(
      JSON.stringify({
        id,
        method: 'Runtime.evaluate',
        params: {
          expression: `(async () => { ${PRELUDE} ${code} })()`,
          awaitPromise: true,
          returnByValue: true,
        },
      }),
    );
    const { result } = await answer;
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description ?? 'evaluation failed');
    }
    return result.result.value;
  }

  /** Evaluates an expression in the page. */
  page(/** @type {string} */ expression) {
    return this.main(`return wc.executeJavaScript(${JSON.stringify(expression)});`);
  }

  /** @param {string} expression in the page @param {number} [timeoutMs] */
  async until(expression, timeoutMs = 20_000) {
    const end = performance.now() + timeoutMs;
    for (;;) {
      // An evaluation in a page that is just going away may never answer.
      const value = await Promise.race([
        this.page(expression).catch(() => null),
        sleep(1_000).then(() => null),
      ]);
      if (value) return value;
      if (performance.now() > end) throw new Error(`timeout: ${expression}`);
      await sleep(100);
    }
  }

  async screenshot(/** @type {string} */ file) {
    const data = await this.main(`return (await wc.capturePage()).toPNG().toString('base64');`);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, Buffer.from(data, 'base64'));
  }

  /** @param {number} [timeoutMs] @returns {Promise<unknown>} exit code, or 'timeout' */
  waitExit(timeoutMs = 10_000) {
    this.socket?.close(); // Node.js does not exit while a debugger is attached
    return Promise.race([this.exited, sleep(timeoutMs).then(() => 'timeout')]);
  }

  kill() {
    this.child.kill('SIGKILL');
  }
}
