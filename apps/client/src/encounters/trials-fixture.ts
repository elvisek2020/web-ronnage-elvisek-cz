/** HN, PV1: both trials for the unit tests and the trace of the client (no content of the game), in the zone of the traces (`testing/fake-room.ts`). */
import type { EncounterGuide } from '@ronnage/content-schema';
import { TEST_SUMMIT_ZONE } from './summit-fixture';

const phases = (...ids: string[]) =>
  ids.map((id) => ({ id, nameKey: `encounter.test.phase.${id}` }));

export const TEST_ARMOUR: EncounterGuide = {
  ...{ id: 'encounter.armour', nameKey: 'encounter.armour.name', zone: TEST_SUMMIT_ZONE },
  ...{ mob: 'mob.nobody', asleep: true, draughts: 3 },
  arena: { x: 90, z: 60, radius: 14 },
  object: { model: 'armour_stand', x: 90, z: 59, useRadiusM: 2.5 },
  phases: phases('guards', 'calls', 'gropes'),
  skin: { opensMs: 10_000, kneelsMs: 3000, shutsOnMark: false },
  drops: {
    ...{ model: 'chandelier', r: 3.3, useRadiusM: 1, pullMs: 800 },
    places: [
      { id: 'rope_west', x: 82, z: 62, rope: { x: 82, z: 66 } },
      { id: 'rope_east', x: 98, z: 62, rope: { x: 98, z: 66 } },
    ],
  },
};
export const TEST_STAG: EncounterGuide = {
  ...{ id: 'encounter.stag', nameKey: 'encounter.stag.name', zone: TEST_SUMMIT_ZONE },
  ...{ mob: 'mob.listener', asleep: true, draughts: 3 },
  arena: { x: 110, z: 160, radius: 17 },
  object: { model: 'stone_stag', x: 120, z: 156, useRadiusM: 3 },
  phases: phases('listens', 'repeats', 'answers'),
  skin: { opensMs: 12_000, kneelsMs: 3000, shutsOnMark: true },
  hush: { fadeMs: 2000, listenMs: 2500, forgiveMs: 300 },
};
