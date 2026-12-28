import { expect, it } from 'vitest';
import { TEST_WORLD_GUIDE } from '../world-guide';
import { areasAt, mobsNear } from './surroundings';

it('names every area that contains the place', () => {
  const [town, meadow] = TEST_WORLD_GUIDE.zones['zone.test']!.areas;
  const fields = { ...meadow!, id: 'fields', rect: { x: 0, z: 0, width: 100, depth: 100 } };
  const at = (x: number, z: number) => [...areasAt([town!, meadow!, fields], { x, z })];
  expect(at(10, 10)).toEqual(['town', 'fields']);
  expect(at(40, 10)).toEqual(['meadow', 'fields']);
  expect(at(100, 10)).toEqual([]);
});

it('sees creatures alive, near and at peace', () => {
  const mob = (templateId: string, x: number, more = {}) => ({
    ...{ templateId, x, z: 0, dead: false, targetId: 0 },
    ...more,
  });
  const near = mobsNear(
    [
      mob('mob.fox', 20),
      mob('mob.wolf', 26),
      mob('mob.boar', 5, { targetId: 3 }),
      mob('mob.toad', 5, { dead: true }),
      null,
    ],
    { x: 0, z: 0 },
    25,
  );
  expect([...near]).toEqual(['mob.fox']);
});
