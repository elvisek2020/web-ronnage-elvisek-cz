import type { InvasionReward } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import { eventRewardFor } from './event-reward';

const fixed: InvasionReward = {
  min_share: 0.02,
  hold_s: 60,
  xp: 300,
  sp: 30,
  currency: 120,
  item_chance: 1,
  items: [
    { item: 'item.small', weight: 1, qty: 2, levels: { max: 2 } },
    { item: 'item.big', weight: 1, qty: 1, levels: { min: 3 } },
    { item: 'item.staff', weight: 1, qty: 1 },
    { item: 'item.late', weight: 1, qty: 1 },
  ],
};
const byLevel: InvasionReward = {
  ...fixed,
  by_level: { xp_share: 0.04, min_xp: 20, sp_per_xp: 0.1, gold: [5, 6, 7, 8] },
};
const rules = {
  xpToNext: [100, 1000, 10_000],
  items: {
    'item.small': {},
    'item.big': { req_level: 3 },
    'item.staff': { classes: ['class.mage'] },
    'item.late': { req_level: 4 },
  },
};
const names = (level: number, classId = 'class.warden', reward = byLevel) =>
  eventRewardFor(reward, { level, classId }, rules).items.map((entry) => entry.item);

describe('eventRewardFor', () => {
  it('pays a share of the level, never less than the minimum', () => {
    const at = (level: number) => {
      const { xp, sp, currency } = eventRewardFor(byLevel, { level, classId: 'x' }, rules);
      return [xp, sp, currency];
    };
    expect(at(1)).toEqual([20, 2, 5]);
    expect(at(2)).toEqual([40, 4, 6]);
    expect(at(3)).toEqual([400, 40, 7]);
    // The cap: no XP, SP and gold like the last level.
    expect(at(4)).toEqual([0, 40, 8]);
    expect(at(9)).toEqual([0, 40, 8]);
  });

  it('offers only what the character can use now', () => {
    expect(names(1)).toEqual(['item.small']);
    expect(names(3)).toEqual(['item.big']);
    expect(names(4, 'class.mage')).toEqual(['item.big', 'item.staff', 'item.late']);
  });

  it('without `by_level` it is the fixed reward for everybody', () => {
    expect(eventRewardFor(fixed, { level: 15, classId: 'x' }, rules)).toMatchObject({
      xp: 300,
      sp: 30,
      currency: 120,
    });
    expect(names(1, 'class.warden', fixed)).toEqual(['item.small', 'item.staff', 'item.late']);
  });
});
