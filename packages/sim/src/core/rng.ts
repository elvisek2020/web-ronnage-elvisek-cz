/**
 * Injected deterministic PRNG. Same seed => same sequence on every platform.
 * Never use Math.random() in packages/sim.
 *
 * Algorithm: xoshiro128** 1.1 (Blackman & Vigna, https://prng.di.unimi.it/xoshiro128starstar.c),
 * 128-bit state, period 2^128 - 1. The state is expanded from the seed with splitmix32, so
 * nearby seeds give unrelated streams. Only 32-bit integer ops (`Math.imul`, shifts, `>>> 0`)
 * are used, which are exact in every JS engine.
 *
 * Every method consumes a fixed number of draws per call where possible (`chance` always one,
 * `float`/`pick`/`weightedIndex` always one); `int` uses rejection sampling and may consume
 * more, still deterministically.
 */
export interface Rng {
  readonly seed: number;
  /** Float in [0, 1). */
  next(): number;
  /** Integer in [min, max] (inclusive). */
  int(min: number, max: number): number;
  /** Float in [min, max). */
  float(min: number, max: number): number;
  /** True with probability p (0..1). */
  chance(p: number): boolean;
  /** Uniform pick; throws on empty input. */
  pick<T>(items: readonly T[]): T;
  /** Index chosen proportionally to non-negative weights; throws if all are zero. */
  weightedIndex(weights: readonly number[]): number;
}

const UINT32_RANGE = 0x1_0000_0000;

/** splitmix32: seeds the xoshiro state (avoids an all-zero state). */
function splitmix32(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x9e3779b9) >>> 0;
    let z = s;
    z = Math.imul(z ^ (z >>> 16), 0x85ebca6b);
    z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35);
    return (z ^ (z >>> 16)) >>> 0;
  };
}

function rotl(x: number, k: number): number {
  return ((x << k) | (x >>> (32 - k))) >>> 0;
}

/**
 * Raw xoshiro128** generator over a 4 x uint32 state (not all zero); returns uint32 values.
 * Exposed for reference-vector tests; game code uses `createRng`.
 */
export function xoshiro128ss(state: readonly [number, number, number, number]): () => number {
  let [s0, s1, s2, s3] = state.map((x) => x >>> 0) as [number, number, number, number];
  if ((s0 | s1 | s2 | s3) === 0) throw new RangeError('xoshiro128** state must not be all zero');
  return () => {
    const result = Math.imul(rotl(Math.imul(s1, 5) >>> 0, 7), 9) >>> 0;
    const t = (s1 << 9) >>> 0;
    s2 = (s2 ^ s0) >>> 0;
    s3 = (s3 ^ s1) >>> 0;
    s1 = (s1 ^ s2) >>> 0;
    s0 = (s0 ^ s3) >>> 0;
    s2 = (s2 ^ t) >>> 0;
    s3 = rotl(s3, 11);
    return result;
  };
}

/** `seed` must be a safe integer (negative allowed); both 32-bit halves feed the state. */
export function createRng(seed: number): Rng {
  if (!Number.isSafeInteger(seed)) {
    throw new RangeError(`rng seed must be a safe integer, got ${seed}`);
  }
  const lo = seed >>> 0;
  const hi = Math.floor(seed / UINT32_RANGE) >>> 0;
  const mix = splitmix32(lo ^ Math.imul(hi, 0x27d4eb2d));
  const nextU32 = xoshiro128ss([mix(), mix(), mix(), mix()]);
  const next = (): number => nextU32() / UINT32_RANGE;

  return {
    seed,
    next,
    int(min, max) {
      if (!Number.isSafeInteger(min) || !Number.isSafeInteger(max) || min > max) {
        throw new RangeError(`rng.int needs integers min <= max, got [${min}, ${max}]`);
      }
      const range = max - min + 1;
      if (range > UINT32_RANGE) {
        throw new RangeError(`rng.int range must be <= 2^32, got ${range}`);
      }
      // Rejection sampling removes modulo bias.
      const limit = UINT32_RANGE - (UINT32_RANGE % range);
      let u = nextU32();
      while (u >= limit) u = nextU32();
      return min + (u % range);
    },
    float(min, max) {
      if (!Number.isFinite(min) || !Number.isFinite(max) || min > max) {
        throw new RangeError(`rng.float needs finite min <= max, got [${min}, ${max}]`);
      }
      return min + next() * (max - min);
    },
    chance(p) {
      if (!(p >= 0 && p <= 1)) {
        throw new RangeError(`rng.chance needs 0 <= p <= 1, got ${p}`);
      }
      return next() < p;
    },
    pick<T>(items: readonly T[]): T {
      if (items.length === 0) throw new RangeError('rng.pick on an empty array');
      return items[Math.floor(next() * items.length)] as T;
    },
    weightedIndex(weights) {
      let total = 0;
      for (const w of weights) {
        if (!Number.isFinite(w) || w < 0) {
          throw new RangeError(`rng.weightedIndex needs finite weights >= 0, got ${w}`);
        }
        total += w;
      }
      if (total <= 0) throw new RangeError('rng.weightedIndex needs at least one weight > 0');
      const r = next() * total;
      let acc = 0;
      let last = -1;
      for (let i = 0; i < weights.length; i++) {
        const w = weights[i] as number;
        if (w === 0) continue;
        acc += w;
        last = i;
        if (r < acc) return i;
      }
      // Floating-point rounding can leave r == total; fall back to the last non-zero weight.
      return last;
    },
  };
}
