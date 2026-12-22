/**
 * Seeded randomness for the generator: mulberry32 streams and hash-based value noise. Integer
 * arithmetic plus basic float operations only, so the output is identical on every platform.
 */

export type Rand = () => number;

/** mulberry32: uniform floats in [0, 1). */
export function mulberry32(seed: number): Rand {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** 32-bit integer hash (murmur3 finaliser) of a few integers. */
export function hashInts(...values: number[]): number {
  let h = 0x811c9dc5;
  for (const value of values) {
    h = Math.imul(h ^ (value | 0), 0x01000193);
    h ^= h >>> 15;
  }
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/** `hashInts(a, b)` without the rest-argument array (hot path of the noise; same bits). */
function hash2(a: number, b: number): number {
  let h = Math.imul(0x811c9dc5 ^ (a | 0), 0x01000193);
  h ^= h >>> 15;
  h = Math.imul(h ^ (b | 0), 0x01000193);
  h ^= h >>> 15;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/** `hashInts(a, b, c)` without the rest-argument array (hot path of the noise; same bits). */
function hash3(a: number, b: number, c: number): number {
  let h = Math.imul(0x811c9dc5 ^ (a | 0), 0x01000193);
  h ^= h >>> 15;
  h = Math.imul(h ^ (b | 0), 0x01000193);
  h ^= h >>> 15;
  h = Math.imul(h ^ (c | 0), 0x01000193);
  h ^= h >>> 15;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/** FNV-1a of a string, for deriving independent streams from a tag. */
export function hashString(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

/** An independent stream per (seed, tag): changing one scatter pass never shifts another. */
export function stream(seed: number, tag: string): Rand {
  return mulberry32(hashInts(seed, hashString(tag)));
}

function smooth(t: number): number {
  return t * t * (3 - 2 * t);
}

/** Bilinear value noise in [0, 1) with lattice spacing `scale` metres. */
export function valueNoise(seed: number, x: number, z: number, scale: number): number {
  // No closures here: this runs ~50 M times per map (a per-call closure costs more than the math).
  const fx = x / scale;
  const fz = z / scale;
  const ix = Math.floor(fx);
  const iz = Math.floor(fz);
  const tx = smooth(fx - ix);
  const tz = smooth(fz - iz);
  const c00 = hash3(seed, ix, iz) / 4_294_967_296;
  const c10 = hash3(seed, ix + 1, iz) / 4_294_967_296;
  const c01 = hash3(seed, ix, iz + 1) / 4_294_967_296;
  const c11 = hash3(seed, ix + 1, iz + 1) / 4_294_967_296;
  const top = c00 + (c10 - c00) * tx;
  const bottom = c01 + (c11 - c01) * tx;
  return top + (bottom - top) * tz;
}

/** Two octaves of value noise, in [0, 1). */
export function fbm(seed: number, x: number, z: number, scale: number): number {
  return (valueNoise(seed, x, z, scale) * 2 + valueNoise(hash2(seed, 7), x, z, scale / 2.3)) / 3;
}
