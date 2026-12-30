// Cuts the film out of its shots (docs/trailer-tools.md). Usage:
//   node tools/trailer/cut.mjs --film tools/trailer/film.json --shots <folder> --voices <folder> --out <file.mp4|.mov> [--mbit 20] [--light] [--friend B2-vojta]
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { say } from '../touch-check/lab/lab.mjs';
import { soundsOf } from './foley.mjs';
import { titles } from './titles.mjs';
import { cut } from './video.mjs';

// Only an exit takes the browser and the folder of the work away with it.
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => process.exit(1));

const { values: given } = parseArgs({
  options: {
    film: { type: 'string' },
    shots: { type: 'string' },
    voices: { type: 'string' },
    out: { type: 'string' },
    light: { type: 'boolean', default: false },
    friend: { type: 'string', default: 'B2-vojta' },
    mbit: { type: 'string', default: '20' },
    port: { type: 'string', default: '28350' },
  },
});
const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const film = JSON.parse(readFileSync(given.film, 'utf8'));
const { width, height, fps = 60 } = film;
const AUDIO = here('../../apps/client/public/audio/');
const folder = mkdtempSync(join(tmpdir(), 'ronnage-cut-'));
process.once('exit', () => rmSync(folder, { recursive: true, force: true }));

/** Clips stand behind each other; `to` = second of the film at which the next one begins. */
let at = 0;
const clips = film.clips.map(({ shot, from, to, fade = 0 }) => {
  const start = Math.round(at * fps);
  const frames = Math.round(to * fps) - start;
  const clip = { shot, from, at: start / fps, seconds: frames / fps };
  at = to;
  return {
    ...clip,
    file: resolve(given.shots, `${shot}.mov`),
    frames,
    fade: Math.round(fade * fps),
  };
});
const seconds = Math.round(at * fps) / fps;

const files = await titles(film.words, folder, { width, height, port: Number(given.port) });
const overlays = film.words.map(({ from, to, fadeIn = 0.12, fadeOut = 0.18 }, n) => ({
  file: files[n],
  ...{ from: Math.round(from * fps), to: Math.round(to * fps) },
  ...{ fadeIn: Math.round(fadeIn * fps), fadeOut: Math.round(fadeOut * fps) },
}));

/** `voice:`, `friend:` = the recordings, else a file of the game. */
const fileOf = (name) => {
  if (name === 'friend') return resolve(given.voices, `tonik/${given.friend}.wav`);
  if (name.startsWith('voice:')) return resolve(given.voices, name.slice(6));
  return join(AUDIO, name);
};
const heard = (entries = []) => entries.map((entry) => ({ ...entry, file: fileOf(entry.file) }));
const sound = join(folder, 'sound.json');
writeFileSync(
  sound,
  JSON.stringify({
    ...{ seconds, fadeOut: film.fadeOut ?? 1.2 },
    voices: heard(film.voices),
    music: heard(film.music),
    sounds: heard([
      ...(film.sounds ?? []),
      ...clips.flatMap((clip) => soundsOf(clip, film.foley ?? -7)),
    ]),
  }),
);
const audio = join(folder, 'sound.wav');
const loudness = execFileSync('python3', [here('sound.py'), sound, audio], { encoding: 'utf8' });

const out = resolve(given.out);
mkdirSync(dirname(out), { recursive: true });
const list = join(folder, 'film.json');
const isMaster = out.endsWith('.mov');
writeFileSync(
  list,
  JSON.stringify({
    width,
    height,
    clips,
    overlays,
    audio,
    mbit: Number(given.mbit),
    master: isMaster,
    light: given.light,
  }),
);
const pictures = cut(list, out);
// macOS leaves the film as it was before its head moved to the front lying next to it.
for (const name of readdirSync(dirname(out)))
  if (name.startsWith(`${basename(out)}.sb-`)) rmSync(join(dirname(out), name));
say(`${out}: ${pictures} pictures, ${(pictures / fps).toFixed(2)} s, sound ${loudness.trim()}`);
process.exit(0);
