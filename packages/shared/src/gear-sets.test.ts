import { GearSetSchema, type GearSet } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import { gearSetFor, setBonusOf, wornSetsOf } from './gear-sets';
import { gearBonusOf, ZERO_GEAR } from './inventory';

const raw = {
  id: 'set.test',
  name_key: 'set.test.name',
  pieces: {
    'class.warden': ['item.helm', 'item.plate', 'item.legs', 'item.gloves', 'item.boots'],
    'class.rune_mage': ['item.cowl', 'item.robe', 'item.legs', 'item.gloves', 'item.boots'],
  },
  bonus: [
    { worn: 2, stats: { max_hp: 20 } },
    { worn: 3, stats: { pdef: 6, mdef: 6 } },
    {
      worn: 5,
      by_class: {
        'class.warden': { patk: 3, atk_speed_pct: 2 },
        'class.rune_mage': { matk: 5, max_mp: 30 },
      },
    },
  ],
};
const set: GearSet = GearSetSchema.parse(raw);
const SHARED = ['item.legs', 'item.gloves', 'item.boots'];

describe('what clothes that belong together add (R2.4)', () => {
  it('counts worn pieces, and all lines add up', () => {
    expect(setBonusOf([], [set])).toEqual([]);
    expect(setBonusOf(['item.helm', 'item.other'], [set])).toEqual([]);
    expect(setBonusOf(['item.legs', 'item.boots'], [set])).toEqual([{ max_hp: 20 }]);
    expect(setBonusOf(SHARED, [set])).toHaveLength(2);
    expect(setBonusOf([...SHARED, 'item.helm', 'item.plate'], [set])).toEqual([
      { max_hp: 20 },
      { pdef: 6, mdef: 6 },
      { patk: 3, atk_speed_pct: 2 },
    ]);
    expect(setBonusOf(['item.robe', 'item.cowl', ...SHARED], [set]).at(-1)).toEqual({
      matk: 5,
      max_mp: 30,
    });
  });

  it('says for a window what is worn and which lines count', () => {
    const [worn] = wornSetsOf(['item.robe', 'item.boots'], [set]);
    expect(worn).toMatchObject({ classId: 'class.rune_mage', worn: ['item.robe', 'item.boots'] });
    expect(worn!.lines.map(({ worn: n, active }) => [n, active])).toEqual([
      [2, true],
      [3, false],
      [5, false],
    ]);
    expect(gearSetFor(set, 'class.warden', [])!.lines.every(({ active }) => !active)).toBe(true);
    expect(gearSetFor(set, 'class.bard', [])).toBeNull();
    expect(wornSetsOf(['item.robe'], undefined)).toEqual([]);
  });

  it('is part of the one bonus of the gear; what lies in the bag does not count', () => {
    const catalog = { 'item.legs': { stats: { pdef: 17 } }, 'item.boots': { stats: { pdef: 13 } } };
    const worn = [
      { slot: 'equip:legs', itemId: 'item.legs' },
      { slot: 'equip:feet', itemId: 'item.boots' },
      { slot: 'bag:0', itemId: 'item.gloves' },
    ];
    expect(gearBonusOf(worn, catalog, [set], undefined)).toEqual({
      ...ZERO_GEAR,
      pdef: 30,
      maxHp: 20,
    });
    expect(gearBonusOf(worn, catalog, undefined, undefined)).toEqual({ ...ZERO_GEAR, pdef: 30 });
  });

  it('a line of a class needs more pieces than everybody can wear, or nobody could say whose it is', () => {
    const early = { ...raw, bonus: [{ ...raw.bonus[2]!, worn: 3 }] };
    const { success, error } = GearSetSchema.safeParse(early);
    expect(success).toBe(false);
    expect(error!.issues[0]!.message).toContain('3 pieces belong to more than one class');
  });
});
