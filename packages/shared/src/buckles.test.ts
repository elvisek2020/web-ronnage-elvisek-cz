import { EQUIP_SLOTS, type BuckleRules, type ItemStats } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import {
  activeBuckles,
  buckleBonusOf,
  nextBuckleStep,
  sameBuckles,
  temperedBuckles,
} from './buckles';
import { gearBonusOf, ZERO_GEAR } from './inventory';

const plain: ItemStats[] = [{ patk: 1 }, { max_hp: 5 }];
const places = Object.fromEntries(EQUIP_SLOTS.map((slot) => [slot, plain]));
const rules = {
  enabled: true,
  min_level: 20,
  grain: 'item.grain',
  steps: [
    { gold: 10, grains: 1 },
    { gold: 30, grains: 2 },
  ],
  bonus: { 'class.a': { ...places, head: [{ mdef: 2 }, { mdef: 3, max_mp: 4 }] } },
} as unknown as BuckleRules;
const own = (steps: Parameters<typeof temperedBuckles>[0], over: Partial<BuckleRules> = {}) => ({
  ...{ rules: { ...rules, ...over }, classId: 'class.a', steps },
});

describe('buckles', () => {
  it('a step costs what its number says, and after the last one nothing is left', () => {
    expect(nextBuckleStep(rules, undefined, 'head')).toEqual({ step: 1, gold: 10, grains: 1 });
    expect(nextBuckleStep(rules, { head: 1 }, 'head')).toEqual({ step: 2, gold: 30, grains: 2 });
    expect(nextBuckleStep(rules, { head: 2 }, 'head')).toBeNull();
    // More than the content knows (any more): neither a price nor an error.
    expect(nextBuckleStep(rules, { head: 7 }, 'head')).toBeNull();
  });

  it('only exactly the next step goes', () => {
    expect(temperedBuckles(undefined, { slot: 'feet', step: 1 })).toEqual({ feet: 1 });
    expect(temperedBuckles({ feet: 1, head: 2 }, { slot: 'feet', step: 2 })).toEqual({
      ...{ feet: 2, head: 2 },
    });
    for (const step of [0, 1, 3, 1.5, NaN])
      expect(temperedBuckles({ feet: 1 }, { slot: 'feet', step }), `${step}`).toBeNull();
  });

  it('adds up every step of every place into the gear, also of an empty place', () => {
    expect(gearBonusOf([], {}, undefined, own({ head: 2, feet: 1 }))).toEqual({
      ...{ ...ZERO_GEAR, mdef: 5, maxMp: 4, patk: 1 },
    });
    expect(buckleBonusOf(own({ head: 9 }))).toHaveLength(2);
  });

  it('nothing without buckles, asleep, without a part in the content, or for a class nobody thought of', () => {
    for (const none of [
      own(undefined),
      own({}),
      own({ head: 2 }, { enabled: false }),
      { ...own({ head: 2 }), rules: undefined },
      { ...own({ head: 2 }), classId: 'constructor' },
    ])
      expect(buckleBonusOf(none)).toEqual([]);
    expect(activeBuckles({ buckles: rules })).toBe(rules);
    expect(activeBuckles({ buckles: { ...rules, enabled: false } })).toBeUndefined();
    expect(activeBuckles({})).toBeUndefined();
  });

  it('no step and a missing place are the same', () => {
    expect(sameBuckles(undefined, {})).toBe(true);
    expect(sameBuckles({ head: 1 }, { head: 1 })).toBe(true);
    expect(sameBuckles({ head: 1 }, { head: 2 })).toBe(false);
  });
});
