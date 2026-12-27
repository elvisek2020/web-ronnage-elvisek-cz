import type { MobFighters } from '@ronnage/content-schema';
import { expect, it } from 'vitest';
import { fightersFactorOf, isPlacedFor, roofOf } from './tenants';

const FIGHTERS: Pick<MobFighters, 'by_level' | 'max'> = {
  by_level: { 18: 0.45, 19: 0.57, 20: 0.7, 21: 0.8, 22: 0.9 },
  max: 5,
};

it('a further fighter counts by his level, the strongest is free', () => {
  expect(fightersFactorOf(FIGHTERS, [])).toBe(1);
  expect(fightersFactorOf(FIGHTERS, [21])).toBe(1);
  // Design §7.2: a friend below 18 makes nothing longer, one of 23 counts as one of 22.
  expect(fightersFactorOf(FIGHTERS, [4, 21, 17])).toBe(1);
  expect(fightersFactorOf(FIGHTERS, [18, 21])).toBeCloseTo(1.45);
  expect(fightersFactorOf(FIGHTERS, [23, 23, 20])).toBeCloseTo(2.6);
  expect(
    fightersFactorOf(
      FIGHTERS,
      Array.from({ length: 9 }, () => 22),
    ),
  ).toBeCloseTo(4.6);
  expect(fightersFactorOf(undefined, [22, 22])).toBe(1);
});

it('the same creature has the same roof for everybody', () => {
  expect([10, 11, 12].map((id) => roofOf(['bucket', 'keg'], id))).toEqual([
    'bucket',
    'keg',
    'bucket',
  ]);
  expect(roofOf(undefined, 10)).toBeNull();
});

it('a row with a condition stands there for some, one without for everybody', () => {
  const done = (id: string) => id === 'quest.last_row';
  expect(isPlacedFor({ when: { quest_done: 'quest.last_row' } }, done)).toBe(true);
  expect(isPlacedFor({ when: { quest_open: 'quest.last_row' } }, done)).toBe(false);
  expect(isPlacedFor({ when: { quest_open: 'quest.other' } }, done)).toBe(true);
  expect(isPlacedFor({}, done)).toBe(true);
});
