import { describe, expect, it } from 'vitest';
import {
  FALLBACK_HOTBAR_SLOTS,
  TEST_SKILL_CATALOG,
  bakedSkillCatalog,
  classSkillIds,
  defaultHotbar,
  hotbarSlotsOf,
  knownAtLevel,
  skillOf,
} from './catalog';

describe('skill catalog helpers', () => {
  it('has no baked catalog outside a Vite build', () => {
    expect(bakedSkillCatalog()).toBeNull();
  });

  it('reads the places of the whole bar (R2.1: two pages of ten; the fallback is one)', () => {
    expect(FALLBACK_HOTBAR_SLOTS).toBe(10);
    expect(hotbarSlotsOf(TEST_SKILL_CATALOG)).toBe(10);
    expect(hotbarSlotsOf({ ...TEST_SKILL_CATALOG, hotbarSlots: 5 })).toBe(5);
    expect(hotbarSlotsOf(null)).toBe(FALLBACK_HOTBAR_SLOTS);
    expect(hotbarSlotsOf({ ...TEST_SKILL_CATALOG, hotbarSlots: 40 })).toBe(10);
    expect(hotbarSlotsOf({ ...TEST_SKILL_CATALOG, hotbarSlots: 11 })).toBe(11);
    expect(hotbarSlotsOf({ ...TEST_SKILL_CATALOG, hotbarSlots: 20 })).toBe(20);
    expect(hotbarSlotsOf({ ...TEST_SKILL_CATALOG, hotbarSlots: 1 })).toBe(10);
  });

  it('looks skills and class lists up safely', () => {
    expect(skillOf(TEST_SKILL_CATALOG, 'skill.spark_rune')?.castTimeS).toBe(1.5);
    expect(skillOf(TEST_SKILL_CATALOG, 'toString')).toBeUndefined();
    expect(skillOf(null, 'skill.spark_rune')).toBeUndefined();
    expect(classSkillIds(TEST_SKILL_CATALOG, 'class.rune_mage')).toEqual([
      'skill.spark_rune',
      'skill.ward_rune',
      'skill.frost_rune',
    ]);
    expect(classSkillIds(TEST_SKILL_CATALOG, 'class.unknown')).toEqual([]);
    expect(classSkillIds(TEST_SKILL_CATALOG, undefined)).toEqual([]);
  });

  it('default bar: the class skills in book order, the best draughts on 7 and 8 (M4.18)', () => {
    const draughts = [
      { type: 'draught', id: 'healing' },
      { type: 'draught', id: 'mana' },
    ];
    expect(defaultHotbar(TEST_SKILL_CATALOG, 'class.warden')).toEqual([
      { type: 'skill', id: 'skill.heavy_blow' },
      { type: 'skill', id: 'skill.iron_skin' },
      { type: 'skill', id: 'skill.battle_cry' },
      { type: 'skill', id: 'skill.second_wind' },
      null,
      null,
      ...draughts,
      null,
      null,
    ]);
    expect(defaultHotbar(null, 'class.warden')).toEqual([
      ...Array<null>(6).fill(null),
      ...draughts,
      null,
      null,
    ]);
    // A short bar has no place for the draughts.
    const five = { ...TEST_SKILL_CATALOG, hotbarSlots: 5 };
    expect(defaultHotbar(five, 'class.warden')).toEqual([
      { type: 'skill', id: 'skill.heavy_blow' },
      { type: 'skill', id: 'skill.iron_skin' },
      { type: 'skill', id: 'skill.battle_cry' },
      { type: 'skill', id: 'skill.second_wind' },
      null,
    ]);
  });

  it('default bar: the skills behind the fifth come with what is known, the second page starts empty (R2.1)', () => {
    const six = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id) => `skill.${id}`);
    const entry = TEST_SKILL_CATALOG.skills['skill.heavy_blow'];
    if (!entry) throw new Error('fixture');
    const catalog = {
      ...TEST_SKILL_CATALOG,
      hotbarSlots: 20,
      skills: Object.fromEntries(six.map((id) => [id, { ...entry, id }])),
      classes: { 'class.warden': six },
    };
    const skillsOn = (known?: string[]) =>
      defaultHotbar(catalog, 'class.warden', known).flatMap((held, place) =>
        held?.type === 'skill' ? [`${place}:${held.id.slice(6)}`] : [],
      );
    expect(skillsOn()).toEqual(['0:a', '1:b', '2:c', '3:d', '4:e']);
    expect(skillsOn(six.slice(0, 6))).toEqual(['0:a', '1:b', '2:c', '3:d', '4:e', '5:f']);
    expect(skillsOn(six).slice(5)).toEqual(['5:f', '8:g']);
    expect(defaultHotbar(catalog, 'class.warden')).toHaveLength(20);
  });

  it('known at a level follows level_required', () => {
    expect(knownAtLevel(TEST_SKILL_CATALOG, 'class.warden', 1)).toEqual([
      'skill.heavy_blow',
      'skill.iron_skin',
    ]);
    expect(knownAtLevel(TEST_SKILL_CATALOG, 'class.warden', 8)).toHaveLength(4);
  });
});
