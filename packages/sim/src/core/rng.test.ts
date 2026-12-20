import { describe, expect, it } from 'vitest';
import { createRng, xoshiro128ss } from './rng';

const draws = (seed: number, n: number): number[] => {
  const rng = createRng(seed);
  return Array.from({ length: n }, () => rng.next());
};

describe('xoshiro128ss', () => {
  it('matches the reference implementation for state [1, 2, 3, 4]', () => {
    const next = xoshiro128ss([1, 2, 3, 4]);
    // Values from the C reference (prng.di.unimi.it/xoshiro128starstar.c).
    expect([next(), next(), next(), next(), next(), next()]).toEqual([
      11520, 0, 5927040, 70819200, 2031721883, 1637235492,
    ]);
  });

  it('rejects the all-zero state', () => {
    expect(() => xoshiro128ss([0, 0, 0, 0])).toThrow(RangeError);
  });
});

describe('createRng', () => {
  it('same seed -> identical sequence', () => {
    expect(draws(42, 1000)).toEqual(draws(42, 1000));
  });

  it('different seeds -> different sequences (incl. seeds that differ only above 32 bits)', () => {
    expect(draws(42, 10)).not.toEqual(draws(43, 10));
    expect(draws(1, 10)).not.toEqual(draws(1 + 2 ** 32, 10));
    expect(draws(-1, 10)).not.toEqual(draws(1, 10));
  });

  it('keeps a stable stream for seed 42 (changing it breaks replays and golden tests)', () => {
    const rng = createRng(42);
    expect(Array.from({ length: 5 }, () => rng.int(0, 1_000_000))).toEqual([
      320087, 945353, 755803, 134642, 755841,
    ]);
  });

  it('next() stays in [0, 1)', () => {
    for (const x of draws(7, 10_000)) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
    }
  });

  it('int() is inclusive and covers the whole range', () => {
    const rng = createRng(3);
    const seen = new Set<number>();
    for (let i = 0; i < 2000; i++) seen.add(rng.int(-2, 3));
    expect([...seen].sort((a, b) => a - b)).toEqual([-2, -1, 0, 1, 2, 3]);
    expect(rng.int(5, 5)).toBe(5);
    expect(rng.int(0, 2 ** 32 - 1)).toBeLessThan(2 ** 32);
  });

  it('float() stays in [min, max)', () => {
    const rng = createRng(9);
    for (let i = 0; i < 1000; i++) {
      const x = rng.float(-1.5, 2.5);
      expect(x).toBeGreaterThanOrEqual(-1.5);
      expect(x).toBeLessThan(2.5);
    }
  });

  it('chance() honours the edges and always consumes one draw', () => {
    const a = createRng(5);
    const b = createRng(5);
    expect(a.chance(0)).toBe(false);
    expect(a.chance(1)).toBe(true);
    b.next();
    b.next();
    expect(a.next()).toBe(b.next());
  });

  it('pick() and weightedIndex() never select impossible options', () => {
    const rng = createRng(11);
    for (let i = 0; i < 1000; i++) {
      expect(['a', 'b', 'c']).toContain(rng.pick(['a', 'b', 'c']));
      expect([1, 3]).toContain(rng.weightedIndex([0, 1, 0, 2, 0]));
    }
  });

  it('weightedIndex() roughly follows the weights', () => {
    const rng = createRng(13);
    const counts = [0, 0];
    for (let i = 0; i < 10_000; i++) counts[rng.weightedIndex([1, 3])]! += 1;
    expect(counts[1]! / 10_000).toBeCloseTo(0.75, 1);
  });

  it('rejects invalid arguments', () => {
    expect(() => createRng(1.5)).toThrow(RangeError);
    expect(() => createRng(Number.NaN)).toThrow(RangeError);
    const rng = createRng(1);
    expect(() => rng.int(3, 2)).toThrow(RangeError);
    expect(() => rng.int(0.5, 2)).toThrow(RangeError);
    expect(() => rng.int(0, 2 ** 32)).toThrow(RangeError);
    expect(() => rng.float(2, 1)).toThrow(RangeError);
    expect(() => rng.chance(1.1)).toThrow(RangeError);
    expect(() => rng.chance(Number.NaN)).toThrow(RangeError);
    expect(() => rng.pick([])).toThrow(RangeError);
    expect(() => rng.weightedIndex([0, 0])).toThrow(RangeError);
    expect(() => rng.weightedIndex([1, -1])).toThrow(RangeError);
  });
});
