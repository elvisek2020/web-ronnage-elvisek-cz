// The Swift program of this folder, built once per version of it, and what the tools ask it for.
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SOURCE = fileURLToPath(new URL('video.swift', import.meta.url));

export function videoTool() {
  const version = createHash('sha256').update(readFileSync(SOURCE)).digest('hex').slice(0, 12);
  const dir = join(homedir(), 'Library/Caches/ronnage-trailer');
  const tool = join(dir, `video-${version}`);
  if (existsSync(tool)) return tool;
  mkdirSync(dir, { recursive: true });
  // Built aside: a stopped build never leaves half a program behind.
  execFileSync('swiftc', ['-O', '-suppress-warnings', SOURCE, '-o', `${tool}.new`], {
    stdio: 'inherit',
  });
  renameSync(`${tool}.new`, tool);
  return tool;
}

const run = (...args) =>
  execFileSync(videoTool(), args.map(String), { encoding: 'utf8', maxBuffer: 1 << 28 });

/** Takes raw RGBA pictures one after another; `end()` answers how many there are in the film. */
export function encoder(out, width, height, fps) {
  const child = spawn(videoTool(), ['encode', out, width, height, fps].map(String), {
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  let text = '';
  child.stdout.on('data', (data) => (text += data));
  const ended = new Promise((done, failed) => {
    child.once('error', failed);
    child.stdin.once('error', failed);
    child.once('exit', (code) =>
      code === 0 ? done(Number(text)) : failed(new Error(`the encoder ended with ${code}`)),
    );
  });
  ended.catch(() => {});
  return {
    push: (picture) =>
      child.stdin.write(picture)
        ? undefined
        : Promise.race([new Promise((go) => child.stdin.once('drain', go)), ended]),
    end() {
      child.stdin.end();
      return ended;
    },
  };
}

export const statsOf = (film) => JSON.parse(run('stats', film));
/** Where a piece of the film changed at one stroke: `{picture, pieces, x, y, change}`. */
export const popsOf = (film) =>
  run('pops', film)
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .map(([picture, pieces, x, y, change]) => ({ picture, pieces, x, y, change }));
export const stills = (film, out, columns, width, times) =>
  run('stills', film, out, columns, width, ...times);
export const even = (
  film,
  out,
  { fps = 60, codec = 'prores', mbit = 40, from, to, slack = 0.5 / fps },
) => Number(run('even', film, out, fps, codec, mbit, from, to, slack));
export const sheet = (out, columns, width, files) => run('sheet', out, columns, width, ...files);
/** Makes a film of what `record.mjs` took out of the browser. `rate` = speed of the game then, the film runs at the full one. */
export const wrap = (packed, film, rate = 1) => Number(run('wrap', packed, film, rate));
/** A film of the pictures with these numbers (`choose` in record.mjs). */
export function pick(film, out, numbers) {
  writeFileSync(`${out}.numbers`, numbers.join('\n'));
  const count = Number(run('pick', film, out, `${out}.numbers`));
  rmSync(`${out}.numbers`);
  if (count !== numbers.length) throw new Error(`${count} pictures instead of ${numbers.length}`);
}
/** The whole film out of its list of clips, words and sound (`cut.mjs`). */
export const cut = (list, out) => Number(run('cut', list, out));
