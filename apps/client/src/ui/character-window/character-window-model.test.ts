import { GearSetsSchema, type ItemCatalogEntry } from '@ronnage/content-schema';
import { EQUIP_SLOTS, type StatsMessage } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import { TEST_ITEM_CATALOG } from '../../inventory/item-catalog';
import {
  EQUIP_LEFT,
  EQUIP_RIGHT,
  equipMove,
  figureDrop,
  gridMove,
  isWindowKey,
  previewDeltas,
  shortReason,
  statsColumnModel,
  unusableReason,
  viewShiftFor,
} from './character-window-model';

const STATS: StatsMessage = {
  level: 2,
  attributes: { str: 12, dex: 11, con: 13, int: 8, wis: 9, will: 10 },
  maxHp: 159,
  maxMp: 47,
  patk: 23,
  pdef: 18,
  matk: 7,
  mdef: 11,
  atkSpeed: 1.08,
  critChance: 0.112,
  attackRange: 1.8,
};

const item = (id: string): ItemCatalogEntry => {
  const entry = TEST_ITEM_CATALOG.items[id];
  if (!entry) throw new Error(id);
  return entry;
};
const club = item('item.test_club');
const cap = item('item.test_cap');
const draught = item('item.test_draught');
const warden = { classId: 'class.warden', level: 5 };

describe('statsColumnModel (M4.14 §6.2)', () => {
  it('lists six attributes, nine combat values, experience and skill points', () => {
    const model = statsColumnModel(
      { ...STATS, atkSpeed: 1.0804 },
      { level: 2, xp: 263, xpToNext: 528, sp: 7 },
    );
    expect(model.attributes.map((row) => [row.labelKey, row.value])).toEqual([
      ['ui.stats.attr.str', 12],
      ['ui.stats.attr.dex', 11],
      ['ui.stats.attr.con', 13],
      ['ui.stats.attr.int', 8],
      ['ui.stats.attr.wis', 9],
      ['ui.stats.attr.will', 10],
    ]);
    expect(model.combat).toHaveLength(9);
    expect(model.combat[0]).toEqual({ labelKey: 'ui.stats.max_hp', value: 159, stat: 'maxHp' });
    // Three groups: health and mana | attack and defence | speed, crit and range.
    expect(model.combat.flatMap((row, i) => (row.group ? [i] : []))).toEqual([2, 6]);
    // Short forms for the narrow column.
    expect(model.combat[6]?.value).toEqual({
      key: 'ui.character_window.atk_speed_value',
      params: { value: 1.08 },
    });
    expect(model.combat[7]).toEqual({
      labelKey: 'ui.character_window.crit',
      value: { key: 'ui.stats.crit_value', params: { value: 0.112 } },
    });
    expect(model.sp).toBe(7);
    // 49.8 %, floored like the XP bar.
    expect(model.xp?.value).toEqual({ key: 'ui.character_window.xp_value', params: { pct: 0.49 } });
    expect(model.xp?.fillPct).toBeCloseTo(49.8, 1);
  });

  it('names the highest level instead of a percentage', () => {
    const model = statsColumnModel(null, { level: 20, xp: 0, xpToNext: 0, sp: 9 });
    expect(model.xp).toEqual({ fillPct: 100, value: { key: 'ui.character_window.xp_max' } });
  });

  it('shows what it has before both messages arrived', () => {
    expect(statsColumnModel(null, null)).toEqual({
      attributes: [],
      combat: [],
      xp: null,
      sp: null,
    });
    expect(statsColumnModel(STATS, null).combat).toHaveLength(9);
  });
});

describe('previewDeltas (M4.14 §6.4)', () => {
  it('shows every bonus of an item for an empty place', () => {
    expect(previewDeltas(club, null, [cap], 1)).toEqual({ patk: 8 });
  });

  it('shows gains and losses against the worn item', () => {
    const heavy = { ...club, stats: { patk: 5, pdef: 1, max_hp: 20, mdef: 3 } };
    const worn = { ...club, stats: { patk: 8, mdef: 3, max_mp: 4 } };
    expect(previewDeltas(heavy, worn, [worn], 1)).toEqual({
      patk: -3,
      pdef: 1,
      maxHp: 20,
      maxMp: -4,
    });
  });

  it('scales the attack speed by the summed percentages with and without the swap', () => {
    const fast = { ...club, stats: { atk_speed_pct: 10 } };
    const gloves = { ...cap, stats: { atk_speed_pct: 5 } };
    const slow = { ...club, stats: { atk_speed_pct: -5 } };
    // Worn: 5 % + (−5 %) = 0 %; with the swap 5 % + 10 % = 15 %.
    expect(previewDeltas(fast, slow, [gloves, slow], 1.2)).toEqual({ atkSpeed: 0.18 });
    expect(previewDeltas(slow, fast, [gloves, fast], 1.15)).toEqual({ atkSpeed: -0.15 });
    // Without `stats` there is nothing to scale.
    expect(previewDeltas(fast, null, [], null)).toEqual({});
  });

  it('counts the bonus of a set that starts or ends with the swap (R2.4)', () => {
    const sets = GearSetsSchema.parse([
      {
        id: 'set.test',
        name_key: 'set.test.name',
        pieces: { 'class.warden': ['item.test_cap', 'item.test_club'] },
        bonus: [{ worn: 2, stats: { max_hp: 20, atk_speed_pct: 10 } }],
      },
    ]);
    const off = { sets, worn: [cap.id] };
    expect(previewDeltas(club, null, [cap], 1, off)).toEqual({
      patk: 8,
      maxHp: 20,
      atkSpeed: 0.1,
    });
    const other = { ...club, id: 'item.other' };
    const on = { sets, worn: [cap.id, club.id] };
    expect(previewDeltas(other, club, [cap, club], 1.1, on)).toEqual({
      maxHp: -20,
      atkSpeed: -0.1,
    });
  });

  it('is empty for the same bonuses', () => {
    expect(previewDeltas(club, { ...club, id: 'item.other' }, [club], 1)).toEqual({});
  });
});

describe('unusableReason (M4.14 §6.4)', () => {
  it('answers with the refusal texts of the server, class before level', () => {
    expect(unusableReason(club, warden)).toBeNull();
    expect(unusableReason(club, { classId: 'class.warden', level: 1 })).toEqual({
      i18nKey: 'error.inventory.level_too_low',
      params: { level: 2 },
    });
    expect(unusableReason(club, { classId: 'class.emberweaver', level: 1 })).toEqual({
      i18nKey: 'error.inventory.wrong_class',
    });
  });

  it('covers consumables with a level, never materials', () => {
    const strong = { ...draught, reqLevel: 9 };
    expect(unusableReason(strong, warden)?.params).toEqual({ level: 9 });
    expect(unusableReason({ ...strong, use: null }, warden)).toBeNull();
  });
});

describe('shortReason (action row)', () => {
  it('says the level or the class in a few words, nothing for a fine item', () => {
    const low = { classId: 'class.warden', level: 1 };
    expect(shortReason(club, unusableReason(club, low))).toEqual({
      i18nKey: 'ui.inventory.req_level',
      params: { level: 2 },
    });
    const other = { classId: 'class.emberweaver', level: 9 };
    expect(shortReason(club, unusableReason(club, other))).toEqual({
      i18nKey: 'ui.character_window.wrong_class',
    });
    expect(shortReason(club, null)).toBeNull();
  });
});

describe('viewShiftFor (the own character beside the window)', () => {
  it('moves the picture by what the docked window covers at 1920 × 1080', () => {
    expect(viewShiftFor({ left: 919, top: 502 }, 1920, 1080)).toEqual({ x: 141, y: 0 });
  });

  it('moves the picture up into the free band where the window covers the middle', () => {
    // The figure's feet end right above the window, its head stays well below the top.
    for (const [rect, width, height] of [
      [{ left: 316, top: 222 }, 1280, 720],
      [{ left: 255, top: 293 }, 1024, 768],
    ] as const) {
      const { x, y } = viewShiftFor(rect, width, height);
      const middle = height / 2 - y;
      expect(x).toBe(0);
      expect(middle).toBeLessThan(rect.top - 35);
      expect(middle).toBeGreaterThan(140);
    }
  });

  it('stays when the middle is free, the window is closed or leaves no room above', () => {
    const none = { x: 0, y: 0 };
    expect(viewShiftFor(null, 1920, 1080)).toEqual(none);
    expect(viewShiftFor({ left: 1100, top: 502 }, 1920, 1080)).toEqual(none);
    expect(viewShiftFor({ left: 919, top: 800 }, 1920, 1080)).toEqual(none);
    expect(viewShiftFor({ left: 24, top: 77 }, 1280, 720)).toEqual(none);
  });
});

describe('figureDrop (M4.14 §6.4)', () => {
  const inBag = { slot: 'bag:2', instanceId: 'a', itemId: 'item.test_club', qty: 1 };

  it('puts a bag item on, wherever on the figure it falls', () => {
    expect(figureDrop(inBag, club, warden)).toEqual({
      kind: 'equip',
      slot: 'right_hand',
      instanceId: 'a',
    });
  });

  it('says why an item cannot be worn instead of sending it', () => {
    expect(figureDrop(inBag, club, { classId: 'class.warden', level: 1 })).toMatchObject({
      kind: 'refused',
      reason: { i18nKey: 'error.inventory.level_too_low' },
    });
  });

  it('is no target for consumables, unknown and worn items', () => {
    expect(figureDrop({ ...inBag, itemId: draught.id }, draught, warden)).toBeNull();
    expect(figureDrop(inBag, undefined, warden)).toBeNull();
    expect(figureDrop({ ...inBag, slot: 'equip:right_hand' }, club, warden)).toBeNull();
  });
});

describe('keyboard in the window (M4.14 §6.1)', () => {
  it('keeps only its own keys, the world gets the rest', () => {
    for (const key of ['ArrowUp', 'Home', 'End', 'Tab', 'Enter', ' ', 'Delete']) {
      expect(isWindowKey(key), key).toBe(true);
    }
    for (const key of ['w', 'a', 'c', 'i', '1', 'Escape', 'Shift', 'g', '/']) {
      expect(isWindowKey(key), key).toBe(false);
    }
  });

  it('moves in the bag grid without wrapping', () => {
    expect(gridMove('ArrowRight', 7, 40, 8)).toBe(8);
    expect(gridMove('ArrowDown', 3, 40, 8)).toBe(11);
    expect(gridMove('ArrowUp', 3, 40, 8)).toBe(3);
    expect(gridMove('ArrowLeft', 0, 40, 8)).toBe(0);
    expect(gridMove('ArrowDown', 35, 40, 8)).toBe(35);
    expect(gridMove('Home', 17, 40, 8)).toBe(0);
    expect(gridMove('End', 17, 40, 8)).toBe(39);
    expect(gridMove('Enter', 17, 40, 8)).toBeNull();
    expect(gridMove('Home', 0, 0, 8)).toBeNull();
  });

  it('moves between the equipment places around the figure', () => {
    expect([...EQUIP_LEFT, ...EQUIP_RIGHT].sort()).toEqual([...EQUIP_SLOTS].sort());
    expect(equipMove('ArrowDown', 'head')).toBe('chest');
    expect(equipMove('ArrowUp', 'head')).toBe('head');
    expect(equipMove('ArrowDown', 'right_hand')).toBe('right_hand');
    // The right places stand on rows 2–4: chest | legs, hands | feet, weapon | shield.
    expect(equipMove('ArrowRight', 'head')).toBe('legs');
    expect(equipMove('ArrowRight', 'chest')).toBe('legs');
    expect(equipMove('ArrowRight', 'hands')).toBe('feet');
    expect(equipMove('ArrowRight', 'right_hand')).toBe('left_hand');
    expect(equipMove('ArrowLeft', 'left_hand')).toBe('right_hand');
    expect(equipMove('ArrowLeft', 'legs')).toBe('chest');
    expect(equipMove('ArrowLeft', 'feet')).toBe('hands');
    expect(equipMove('ArrowRight', 'feet')).toBe('feet');
    expect(equipMove('Home', 'feet')).toBe('head');
    expect(equipMove('End', 'head')).toBe('left_hand');
    expect(equipMove('Tab', 'head')).toBeNull();
  });
});
