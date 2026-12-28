import type { EncounterGuide } from '@ronnage/content-schema';
import { expect, it } from 'vitest';
import { summitFight } from './photo-summit';

const fight = (zone: string, model: EncounterGuide['object']['model']): EncounterGuide => ({
  ...{ id: `encounter.${model}`, nameKey: 'a', zone, mob: 'mob.a', phases: [] },
  arena: { x: 0, z: 0, radius: 17 },
  object: { model, x: 1, z: 2, useRadiusM: 3 },
});

it('the pictures of the summit show the fight at the bowl, whatever other fights the zone has', () => {
  const guide = [
    fight('zone.b', 'fire_bowl'),
    fight('zone.a', 'warm_ground'),
    fight('zone.a', 'fire_bowl'),
    fight('zone.a', 'old_lamp'),
  ];
  expect(summitFight(guide, 'zone.a')).toBe(guide[2]);
  expect(summitFight([guide[1]!], 'zone.a')).toBeUndefined();
});
