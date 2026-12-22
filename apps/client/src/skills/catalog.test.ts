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

  it('reads the hotbar size (fallback 5)', () => {
    expect(hotbarSlotsOf(TEST_SKILL_CATALOG)).toBe(5);
    expect(hotbarSlotsOf(null)).toBe(FALLBACK_HOTBAR_SLOTS);
    expect(hotbarSlotsOf({ ...TEST_SKILL_CATALOG, hotbarSlots: 40 })).toBe(5);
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

  it('default bar: attack, sit, the first class skills, padded with empty slots', () => {
    expect(defaultHotbar(TEST_SKILL_CATALOG, 'class.warden')).toEqual([
      { type: 'action', id: 'attack' },
      { type: 'action', id: 'sit' },
      { type: 'skill', id: 'skill.heavy_blow' },
      { type: 'skill', id: 'skill.iron_skin' },
      { type: 'skill', id: 'skill.battle_cry' },
    ]);
    expect(defaultHotbar(null, 'class.warden')).toEqual([
      { type: 'action', id: 'attack' },
      { type: 'action', id: 'sit' },
      null,
      null,
      null,
    ]);
    const small = { ...TEST_SKILL_CATALOG, classes: { 'class.x': ['skill.spark_rune'] } };
    expect(defaultHotbar(small, 'class.x').slice(2)).toEqual([
      { type: 'skill', id: 'skill.spark_rune' },
      null,
      null,
    ]);
  });

  it('known at a level follows level_required', () => {
    expect(knownAtLevel(TEST_SKILL_CATALOG, 'class.warden', 1)).toEqual([
      'skill.heavy_blow',
      'skill.iron_skin',
    ]);
    expect(knownAtLevel(TEST_SKILL_CATALOG, 'class.warden', 8)).toHaveLength(4);
  });
});
