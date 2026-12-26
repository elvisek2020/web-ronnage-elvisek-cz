/**
 * Encoder and decoder of the sounds the pipeline makes (voices.ts, sounds.ts): `afconvert` of macOS, local only. The same sound
 * always gives the same bytes.
 */
import { execFile } from 'node:child_process';
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { promisify } from 'node:util';
import { readWav, type Sound, writeWav } from './pcm';

/** Encoder and decoder; tests bring their own. */
export interface Codec {
  /** Any sound file → one channel of 16 bits. */
  decode(file: string): Promise<Sound>;
  /** AAC-LC, 64 kbit/s, in `.m4a`. */
  encode(sound: Sound): Promise<Uint8Array>;
}

const run = promisify(execFile);

/**
 * `afconvert` of macOS. Its encoder rounds differently by where its memory lies, and that depends on how long the
 * environment and the arguments of the process are. So both are always the same: nothing, and short names in `dir`.
 */
const afconvert = (dir: string, ...args: readonly string[]) =>
  run('/usr/bin/afconvert', args, { cwd: dir, env: {} });

export const macCodec: Codec = {
  decode: (file) =>
    inTemp(async (dir) => {
      const from = `from${extname(file)}`;
      await copyFile(file, join(dir, from));
      await afconvert(dir, '-f', 'WAVE', '-d', 'LEI16', '-c', '1', from, 'sound.wav');
      return readWav(await readFile(join(dir, 'sound.wav')));
    }),
  encode: (sound) =>
    inTemp(async (dir) => {
      await writeFile(join(dir, 'sound.wav'), writeWav(sound));
      const format = ['-f', 'm4af', '-d', 'aac', '-b', '64000', '--no-filler'];
      await afconvert(dir, ...format, 'sound.wav', 'sound.m4a');
      return withoutTimes(await readFile(join(dir, 'sound.m4a')));
    }),
};

async function inTemp<T>(task: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'ronnage-sound-'));
  try {
    return await task(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export const decodeBytes = (codec: Codec, bytes: Uint8Array): Promise<Sound> =>
  inTemp(async (dir) => {
    const file = join(dir, 'clip.m4a');
    await writeFile(file, bytes);
    return codec.decode(file);
  });

/** Boxes that hold boxes, on the way to the dates and to the table of the chunks. */
const BOXES = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl']);
const DATED = new Set(['mvhd', 'tkhd', 'mdhd']);

/** Every box of an m4a: its type, where it begins and how long it is; the insides of `BOXES` too. */
function* boxesOf(
  bytes: Uint8Array,
  from = 0,
  to = bytes.byteLength,
): Generator<{ type: string; at: number; size: number; top: boolean }> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let at = from; at + 8 <= to;) {
    const size = view.getUint32(at);
    if (size < 8 || at + size > to) return;
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    yield { type, at, size, top: to === bytes.byteLength && from === 0 };
    if (BOXES.has(type))
      for (const box of boxesOf(bytes, at + 8, at + size)) yield { ...box, top: false };
    at += size;
  }
}

/** The encoder writes the time of day into the file; without it the same sound gives the same bytes. */
export function withoutTimes(bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(bytes);
  for (const { type, at } of boxesOf(bytes))
    // Version 0: creation and change, 4 bytes each, after version and flags.
    if (DATED.has(type)) out.fill(0, at + 12, at + (out[at + 8] === 1 ? 28 : 20));
  return out;
}

/**
 * R2.4: the encoder leaves room for an editor in front of the sound (`free`, 2.7 kB of zeros on average, a tenth of a clip). Without it the
 * sound (`mdat`) stays the same byte for byte; only the places of its chunks (`stco`) move by as much as was taken away before them.
 */
export function withoutFree(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const boxes = [...boxesOf(bytes)];
  const empty = boxes.filter(({ type, top }) => top && type === 'free');
  const moved = new Uint8Array(bytes);
  const view = new DataView(moved.buffer);
  for (const { type, at } of boxes) {
    if (type === 'co64') throw new Error('m4a: chunks beyond 4 GB');
    if (type !== 'stco') continue;
    const count = view.getUint32(at + 12);
    for (let i = 0; i < count; i += 1) {
      const place = at + 16 + i * 4;
      const from = view.getUint32(place);
      const before = empty.reduce((sum, box) => sum + (box.at < from ? box.size : 0), 0);
      view.setUint32(place, from - before);
    }
  }
  const gone = (index: number) => empty.some(({ at, size }) => index >= at && index < at + size);
  return moved.filter((_, index) => !gone(index));
}
