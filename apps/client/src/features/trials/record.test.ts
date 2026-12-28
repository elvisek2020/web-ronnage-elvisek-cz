import { expect, it } from 'vitest';
import { SilenceRecord, TrialWords } from './record';

const memory = () => {
  const kept = new Map<string, string>();
  return {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
  };
};

it('the fourth fight and the fourth silence of a character are without words, also on another visit', () => {
  const store = memory();
  const first = new TrialWords(store, 'a');
  const fight = (words: TrialWords, mob: number) => {
    const said = words.lampIn(mob);
    words.lampHit(mob);
    // It is still said in this one, whatever hits after it.
    expect(words.lampIn(mob)).toBe(said);
    return said;
  };
  // A fight in which no lamp hit has taught nothing.
  expect([7, 8, 9].map((mob) => first.lampIn(mob))).toEqual([true, true, true]);
  expect([1, 2, 3, 4].map((mob) => fight(first, mob))).toEqual([true, true, true, false]);
  expect([1, 2].map((n) => first.handsIn(n))).toEqual([true, true]);
  const later = new TrialWords(store, 'a');
  expect([later.lampIn(9), later.handsIn(1), later.handsIn(2)]).toEqual([false, true, false]);
  expect([later.tinIn(1), later.tinIn(1), later.tinIn(2)]).toEqual([true, true, false]);
  // Somebody else on the same tablet begins with them.
  expect(new TrialWords(store, 'b').lampIn(9)).toBe(true);
});

it('staff reads what broke each silence', () => {
  const record = new SilenceRecord();
  record.over(true);
  record.heard('stick');
  record.over(false);
  record.heard('skill');
  record.over(false);
  record.over(true);
  expect(record.take()).toEqual({
    ...{ all: 4, kept: 2 },
    broken: [
      { n: 2, noise: 'stick' },
      { n: 3, noise: 'skill' },
    ],
  });
  expect(record.take().all).toBe(0);
});
