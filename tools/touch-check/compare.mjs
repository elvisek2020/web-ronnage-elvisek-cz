#!/usr/bin/env node
// Compares two folders of pictures (`check.mjs --still --out`), point by point: node compare.mjs <before> <after>.
// Ends with 1 when one differs or is missing.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { inflateSync } from 'node:zlib';
import { say } from './lab/lab.mjs';

/** The PNGs of Chrome: 8 bits, RGB or RGBA, not interlaced. */
export function decode(file) {
  const data = Buffer.isBuffer(file) ? file : readFileSync(file);
  const parts = [];
  let width = 0;
  let height = 0;
  let step = 0;
  for (let at = 8; at < data.length;) {
    const length = data.readUInt32BE(at);
    const type = data.toString('latin1', at + 4, at + 8);
    const body = data.subarray(at + 8, at + 8 + length);
    if (type === 'IHDR') {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      step = { 2: 3, 6: 4 }[body[9]] ?? 0;
      if (body[8] !== 8 || step === 0 || body[12] !== 0) throw new Error('unknown kind of PNG');
    } else if (type === 'IDAT') parts.push(body);
    at += length + 12;
  }
  const raw = inflateSync(Buffer.concat(parts));
  const line = width * step;
  const pixels = Buffer.alloc(line * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (line + 1)];
    const from = y * (line + 1) + 1;
    const to = y * line;
    for (let x = 0; x < line; x++) {
      const left = x >= step ? pixels[to + x - step] : 0;
      const up = y > 0 ? pixels[to + x - line] : 0;
      const corner = x >= step && y > 0 ? pixels[to + x - line - step] : 0;
      let guess = 0;
      if (filter === 1) guess = left;
      else if (filter === 2) guess = up;
      else if (filter === 3) guess = (left + up) >> 1;
      else if (filter === 4) {
        const [a, b, c] = [up - corner, left - corner, left + up - 2 * corner].map(Math.abs);
        guess = a <= b && a <= c ? left : b <= c ? up : corner;
      }
      pixels[to + x] = raw[from + x] + guess;
    }
  }
  return { width, height, step, pixels };
}

/** Two runs of the same tree differ by this much in a few points of a soft edge (of 255). */
const NOISE = 8;

/** How many points differ and the box around them, null = none. */
export function difference(a, b) {
  if (a.width !== b.width || a.height !== b.height || a.step !== b.step) return { points: -1 };
  let points = 0;
  let [left, top, right, bottom] = [a.width, a.height, -1, -1];
  for (let at = 0; at < a.pixels.length; at += a.step) {
    let same = true;
    for (let n = 0; n < a.step; n++)
      same &&= Math.abs(a.pixels[at + n] - b.pixels[at + n]) <= NOISE;
    if (same) continue;
    points++;
    const x = (at / a.step) % a.width;
    const y = Math.floor(at / a.step / a.width);
    [left, top, right, bottom] = [
      Math.min(left, x),
      Math.min(top, y),
      Math.max(right, x),
      Math.max(bottom, y),
    ];
  }
  return points === 0 ? null : { points, box: [left, top, right, bottom] };
}

if (import.meta.main) {
  const { positionals } = parseArgs({ allowPositionals: true });
  const [before, after] = positionals;
  if (!before || !after) throw new Error('compare.mjs <before> <after>');
  const names = (dir) => readdirSync(dir).filter((name) => name.endsWith('.png'));
  let different = 0;
  for (const name of [...new Set([...names(before), ...names(after)])].sort()) {
    const files = [before, after].map((dir) => {
      try {
        return readFileSync(join(dir, name));
      } catch {
        return null;
      }
    });
    if (files.includes(null)) {
      different++;
      say(`${name}: only in ${files[0] ? before : after}`);
      continue;
    }
    if (files[0].equals(files[1])) continue;
    const found = difference(...files.map(decode));
    if (!found) continue;
    different++;
    say(
      `${name}: ${found.points < 0 ? 'another size' : `${found.points} points in ${found.box.join(', ')}`}`,
    );
  }
  say(different === 0 ? 'all pictures are equal' : `${different} pictures differ`);
  if (different > 0) process.exitCode = 1;
}
