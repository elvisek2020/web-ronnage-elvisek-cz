/** V3: small rules for the tests: three steps, one thing as the grain, simple numbers. */
import {
  EQUIP_SLOTS,
  type BuckleRules,
  type EquipSlot,
  type ItemStats,
} from '@ronnage/content-schema';

export function testBuckles(over: Partial<BuckleRules> = {}, classId = 'class.trace'): BuckleRules {
  const added = (slot: EquipSlot): ItemStats[] =>
    slot === 'right_hand'
      ? [{ patk: 2 }, { patk: 2 }, { patk: 3, max_hp: 2 }]
      : [
          { pdef: 1, max_hp: 2 },
          { pdef: 1, max_hp: 2 },
          { pdef: 2, mdef: 1 },
        ];
  return {
    enabled: true,
    min_level: 5,
    grain: 'item.pelt',
    steps: [
      { gold: 20, grains: 1 },
      { gold: 60, grains: 2 },
      { gold: 300, grains: 2 },
    ],
    bonus: {
      [classId]: Object.fromEntries(EQUIP_SLOTS.map((slot) => [slot, added(slot)])) as Record<
        EquipSlot,
        ItemStats[]
      >,
    },
    ...over,
  };
}
