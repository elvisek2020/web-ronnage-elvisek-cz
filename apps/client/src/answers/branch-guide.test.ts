import type { SkillCatalog, SkillCatalogEntry } from '@ronnage/content-schema';
import { expect, it } from 'vitest';
import { TEST_SKILL_CATALOG } from '../skills/catalog';
import { testBranchGuide } from './answers-fixture';
import { formsForFriends } from './branch-guide';

it('forms that shield somebody else, each once', () => {
  const like = TEST_SKILL_CATALOG.skills['skill.heavy_blow']!;
  const shield = { kind: 'shield', power: 1, scaling: 1, stat: 'pdef', durationS: 3 } as const;
  const area = { kind: 'circle', r: 5, max_targets: 5 } as const;
  const skill = (id: string, more: Partial<SkillCatalogEntry>) => ({ ...like, ...more, id });
  const catalog: SkillCatalog = {
    ...TEST_SKILL_CATALOG,
    skills: {
      'skill.old': like,
      'skill.around': skill('skill.around', { effects: [{ ...shield, area }] }),
      'skill.weakest': skill('skill.weakest', { ally: 'weakest', effects: [shield] }),
      'skill.light': skill('skill.light', {
        effects: [shield],
        ground: { shape: { kind: 'circle', r: 5 }, at: 'self', friends: true },
      }),
      'skill.self': skill('skill.self', { effects: [shield] }),
    },
  };
  const guide = testBranchGuide('class.a', {
    stay: [
      ['skill.old', 'skill.around'],
      ['skill.old', 'skill.weakest'],
    ],
    go: [
      ['skill.old', 'skill.light'],
      ['skill.old', 'skill.self'],
      ['skill.old', 'skill.around'],
    ],
  });
  expect(formsForFriends(guide, catalog)).toEqual(['skill.around', 'skill.weakest', 'skill.light']);
  expect(formsForFriends(null, catalog)).toEqual([]);
});
