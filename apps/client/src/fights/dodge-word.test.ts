import { expect, it } from 'vitest';
import { DodgeWord } from './dodge-word';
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
