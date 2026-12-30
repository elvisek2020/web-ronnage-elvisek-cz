// The game for the tools of the touch control: the real client from Vite, the real server code, storage in memory,
// everything on 127.0.0.1 and gone at the end (docs/touch-tools.md).
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const TREE = fileURLToPath(new URL('../../../', import.meta.url)).replace(/\/$/u, '');
export const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
export const say = (line = '') => void process.stdout.write(`${line}\n`);

/** Letters only, like a name of a player. */
const letters = (count) =>
  [...randomBytes(count)].map((byte) => String.fromCharCode(97 + (byte % 26))).join('');

/**
 * Starts the game of `tree` on three ports from `port` on (client, control, server). `script` = address of a script
 * the page loads first, `before` = files the server loads first.
 */
export async function startLab({ tree = TREE, port = 5870, script = '', before = [] } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ronnage-lab-'));
  const env = {
    ...process.env,
    LAB_TREE: tree,
    LAB_PORT: String(port),
    LAB_SCRIPT: script,
    LAB_CACHE: join(dir, 'vite'),
  };
  /** Only this process and its server know it (`server.mjs`). */
  const token = randomBytes(32).toString('hex');
  const run = (name, args, more = {}) => {
    const log = openSync(join(dir, `${name}.log`), 'w');
    const child = spawn(process.execPath, args, {
      cwd: tree,
      env: { ...env, ...more },
      stdio: ['ignore', log, log],
    });
    closeSync(log);
    return child;
  };
  const here = (name) => fileURLToPath(new URL(name, import.meta.url));
  const tsx = `${tree}/apps/server/node_modules/tsx/dist/loader.mjs`;
  const children = [
    run(
      'server',
      [...before.flatMap((file) => ['--import', file]), '--import', tsx, here('server.mjs')],
      { LAB_TOKEN: token },
    ),
    run('vite', [here('vite.mjs')]),
  ];
  const end = () => {
    for (const child of children) child.kill('SIGTERM');
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  };
  const interrupted = () => process.exit(1);
  // Also when the tool is stopped in the middle.
  process.once('exit', end).once('SIGINT', interrupted).once('SIGTERM', interrupted);
  const stop = async () => {
    process.off('exit', end).off('SIGINT', interrupted).off('SIGTERM', interrupted);
    end();
    await sleep(300);
  };
  const base = `http://127.0.0.1:${port}`;
  const control = async (body) => {
    const answer = await fetch(`http://127.0.0.1:${port + 1}`, {
      method: 'POST',
      headers: { 'x-lab-token': token },
      body,
    });
    const text = await answer.text();
    if (!answer.ok) throw new Error(text);
    return JSON.parse(text);
  };
  for (const started = Date.now(); ; await sleep(250)) {
    const up = await Promise.all([control('return 1'), fetch(base).then(({ ok }) => ok)]).catch(
      () => null,
    );
    if (up?.[1]) break;
    const ended = children.some(({ exitCode }) => exitCode !== null);
    if (!ended && Date.now() - started < 90_000) continue;
    const logs = ['server', 'vite'].map((name) => readFileSync(join(dir, `${name}.log`), 'utf8'));
    await stop();
    throw new Error(`the game did not start\n${logs.join('\n')}`);
  }
  return { base, control, stop };
}

/**
 * Text of a script for the page: a new account with one character, signed in by the cookie of the page. The address
 * and the password are made here and only this server in memory ever knows them.
 */
export function newPlayer({ name = `Dotek${letters(6)}`, classId = 'class.warden' } = {}) {
  const plain = name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[^a-z]/gu, '');
  const email = `${plain}@ronnage.test`;
  const password = randomBytes(12).toString('hex');
  const post = `(path, body, token) => fetch(path, { method: 'POST', credentials: 'include',
    headers: { 'content-type': 'application/json', 'x-ronnage-csrf': '1', ...(token && { authorization: 'Bearer ' + token }) },
    body: JSON.stringify(body) }).then(async (r) => { if (!r.ok) throw new Error(path + ' ' + r.status + ' ' + await r.text()); return r.json(); })`;
  const signIn = JSON.stringify({ email, password });
  const script = `(async () => { const post = ${post};
    await post('/api/auth/register', ${signIn});
    const { accessToken } = await post('/api/auth/login', ${signIn});
    const made = await post('/api/characters', ${JSON.stringify({ name, classId })}, accessToken);
    return made.character.id; })()`;
  return { name, script };
}
