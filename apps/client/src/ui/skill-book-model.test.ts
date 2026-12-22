import { describe, expect, it } from 'vitest';
import { TEST_SKILL_CATALOG } from '../skills/catalog';
import { firstEmptySlot, skillBookModel, type SkillBookState } from './skill-book-model';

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
      { id: 'attack', labelKey: 'ui.action_bar.slot_attack', icon: 'sword', slots: [1] },
      { id: 'sit', labelKey: 'ui.action_bar.slot_sit', icon: 'sit', slots: [2] },
    ]);
    expect(model.skills.map((row) => [row.skillId, row.locked, row.slots])).toEqual([
      ['skill.heavy_blow', false, [3, 5]],
      ['skill.iron_skin', false, []],
      ['skill.battle_cry', true, []],
      ['skill.second_wind', true, []],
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
});
