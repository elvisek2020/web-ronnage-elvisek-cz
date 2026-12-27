import { describe, expect, it } from 'vitest';
import { CRUST_WORDS, DodgeWord, FightWords } from './dodge-word';
import type { GroundMark } from './ground-marks';

const mark = (id: number) => ({ id }) as GroundMark;
const KEY = 'ronnage.dodge.v1.a';

it('stands as long as the character is inside, for the first marks only, and counts across visits', () => {
  const kept = new Map<string, string>();
  const store = {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
  };
  const word = new DodgeWord(store, KEY, 2);
  expect([null, mark(1), mark(1), null, mark(1)].map((at) => word.shows(at))).toEqual([
    false,
    true,
    true,
    false,
    true,
  ]);
  expect(kept.get(KEY)).toBe('1');
  const later = new DodgeWord(store, KEY, 2);
  expect(later.shows(mark(2))).toBe(true);
  expect(later.shows(mark(3))).toBe(false);
  expect(later.shows(mark(2))).toBe(true);
  expect(new DodgeWord(store, KEY, 2).shows(mark(4))).toBe(false);
});

it('works without a storage and with rubbish in it', () => {
  expect(new DodgeWord(null, KEY, 1).shows(mark(1))).toBe(true);
  expect(new DodgeWord({ getItem: () => 'x', setItem: () => {} }, KEY, 1).shows(mark(1))).toBe(
    true,
  );
});

describe('V1: the two words of a character', () => {
  const kept = new Map<string, string>();
  const store = {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
  };
  const at = { x: 0, z: 0 };
  const lie = (warning: number | null, flood: Partial<GroundMark> | null) => ({
    warningAt: () => (warning === null ? null : mark(warning)),
    floodAt: () => flood as GroundMark | null,
  });

  it('„Na kůru!“ is said for three floods, through their glow, and never in place of „Uhni!“', () => {
    const words = new FightWords(store, 'a', 1);
    // The glow has an id of its own and is the same flood.
    expect(words.now(lie(null, { id: 10, floodId: 10 }), at, 0)).toBe('crust');
    expect(words.now(lie(null, null), at, 0)).toBeNull();
    expect(words.now(lie(null, { id: 11, floodId: 10 }), at, 0)).toBe('crust');
    expect(words.now(lie(1, { id: 11, floodId: 10 }), at, 0)).toBe('dodge');
    expect(kept.get('ronnage.crust.v1.a')).toBe('1');
    expect(words.now(lie(null, { id: 20 }), at, 0)).toBe('crust');
    expect(words.now(lie(null, { id: 30 }), at, 0)).toBe('crust');
    expect(words.now(lie(null, { id: 40 }), at, 0)).toBeNull();
    // „Uhni!“ has said its one: a blow that comes now leaves the word to nobody.
    expect(words.now(lie(2, null), at, 0)).toBeNull();
    expect(words.now(lie(1, null), null, 0)).toBeNull();
    expect(CRUST_WORDS).toBe(3);
  });
});
