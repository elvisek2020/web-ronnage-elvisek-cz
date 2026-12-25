import { describe, expect, it } from 'vitest';
import type { MessageParams } from '../i18n/translator';
import { TEST_SKILL_CATALOG } from '../skills/catalog';
import {
  firstEmptySlot,
  skillBookModel,
  skillCardText,
  slotsText,
  type SkillBookState,
} from './skill-book-model';

/** Stub translator: `key{a=1,b=2}`. */
const t = (key: string, params?: MessageParams) =>
  params
    ? `${key}{${Object.entries(params)
        .map(([k, v]) => `${k}=${v}`)
        .join(',')}}`
    : key;

const skill = (id: string) => {
  const entry = TEST_SKILL_CATALOG.skills[id];
  if (!entry) throw new Error(id);
  return entry;
};

const base: SkillBookState = {
  catalog: TEST_SKILL_CATALOG,
  classId: 'class.warden',
  attackStyle: 'melee',
  known: null,
  level: 1,
  hotbar: [
    { type: 'action', id: 'attack' },
    { type: 'action', id: 'sit' },
    { type: 'skill', id: 'skill.heavy_blow' },
    null,
    { type: 'skill', id: 'skill.heavy_blow' },
  ],
};

describe('skillBookModel', () => {
  it('lists the actions and the class skills in book order with their bar slots', () => {
    const model = skillBookModel(base);
    expect(model.actions).toEqual([
      {
        id: 'attack',
        labelKey: 'ui.basics.attack',
        icon: 'sword',
        hintKey: 'ui.basics.book_attack',
        key: 'none',
      },
      {
        id: 'sit',
        labelKey: 'ui.action_bar.slot_sit',
        icon: 'sit',
        hintKey: 'ui.basics.book_sit',
        key: 'none',
      },
    ]);
    expect(model.skills.map((row) => [row.skillId, row.locked, row.slots])).toEqual([
      ['skill.heavy_blow', false, [3, 5]],
      ['skill.iron_skin', false, []],
      ['skill.battle_cry', true, []],
      ['skill.second_wind', true, []],
    ]);
  });

  it('names the keys of attack and sit and offers the best draughts (M4.18)', () => {
    const draught = { type: 'draught', id: 'mana' } as const;
    const model = skillBookModel({
      ...base,
      hotbar: [draught, null, draught],
      keys: { attack: 'E', sit: null },
    });
    expect(model.actions.map(({ key }) => key)).toEqual(['E', 'none']);
    // Without an item catalog there is no picture; the slots are known anyway.
    expect(model.draughts).toEqual([
      { kind: 'healing', labelKey: 'ui.draught.healing', itemId: null, slots: [] },
      { kind: 'mana', labelKey: 'ui.draught.mana', itemId: null, slots: [1, 3] },
    ]);
  });

  it('uses the known list when it is there, the staff for casters', () => {
    const model = skillBookModel({ ...base, known: ['skill.battle_cry'], attackStyle: 'cast' });
    expect(model.actions[0]?.icon).toBe('staff');
    expect(model.skills.find((r) => r.skillId === 'skill.battle_cry')?.locked).toBe(false);
    expect(model.skills.find((r) => r.skillId === 'skill.heavy_blow')?.locked).toBe(true);
  });

  it('is empty for a class without skills or without a catalog', () => {
    expect(skillBookModel({ ...base, classId: 'class.none' }).skills).toEqual([]);
    expect(skillBookModel({ ...base, catalog: null }).skills).toEqual([]);
  });

  it('finds the first empty slot', () => {
    expect(firstEmptySlot(base.hotbar)).toBe(3);
    expect(firstEmptySlot([{ type: 'action', id: 'sit' }])).toBeNull();
  });

  it('finds the first empty slot of a 10-slot bar (M4.9)', () => {
    const full = Array.from({ length: 9 }, () => ({ type: 'action', id: 'sit' }) as const);
    expect(firstEmptySlot([...full, null])).toBe(9);
    expect(firstEmptySlot([...full, { type: 'action', id: 'attack' }])).toBeNull();
    const model = skillBookModel({
      ...base,
      hotbar: [...full.slice(0, 8), null, { type: 'skill', id: 'skill.iron_skin' }],
    });
    expect(model.skills.find((r) => r.skillId === 'skill.iron_skin')?.slots).toEqual([10]);
  });
});

describe('skill book cards (M4.9)', () => {
  it('builds the compact meta line: level first, then the numbers and the target', () => {
    const text = skillCardText(
      skill('skill.spark_rune'),
      { locked: false, levelRequired: 1, slots: [3, 7] },
      t,
    );
    expect(text.meta).toEqual([
      'ui.skills.level_required{level=1}',
      'ui.skills.mp_cost{mp=8}',
      'ui.skills.cooldown{seconds=2}',
      'ui.skills.cast_time{seconds=1.5}',
      'ui.skills.range{meters=18}',
      'ui.skills.target_enemy',
    ]);
    expect(text.desc).toBe('skill.spark_rune.desc');
    expect(text.slots).toBe('ui.skills.on_slots{slots=3, 7}');
  });

  it('shows "available from level N" on a locked card and no slots note when not on the bar', () => {
    const text = skillCardText(
      skill('skill.battle_cry'),
      { locked: true, levelRequired: 3, slots: [] },
      t,
    );
    expect(text.meta[0]).toBe('ui.skills.locked{level=3}');
    expect(text.slots).toBeNull();
  });

  it('keeps every detail in the tooltip: name, level, numbers, description, effects, slots', () => {
    const lines = skillCardText(
      skill('skill.battle_cry'),
      { locked: false, levelRequired: 3, slots: [5] },
      t,
    ).tooltip.split('\n');
    expect(lines[0]).toBe('skill.battle_cry.name');
    expect(lines[1]).toBe('ui.skills.level_required{level=3}');
    expect(lines[2]).toContain('ui.skills.mp_cost{mp=10}');
    expect(lines[3]).toBe('skill.battle_cry.desc');
    expect(lines.some((line) => line.startsWith('ui.skills.effect_taunt'))).toBe(true);
    expect(lines.some((line) => line.startsWith('ui.skills.effect_buff'))).toBe(true);
    expect(lines.at(-1)).toBe('ui.skills.on_slots{slots=5}');
  });

  it('formats the slots note', () => {
    expect(slotsText([], t)).toBeNull();
    expect(slotsText([1, 10], t)).toBe('ui.skills.on_slots{slots=1, 10}');
    // R2.1: a place of the second page by its own number.
    expect(slotsText([3, 11], t)).toBe(
      'ui.skills.on_slots{slots=3, ui.skillbar.book_place{place=1}}',
    );
  });
});
