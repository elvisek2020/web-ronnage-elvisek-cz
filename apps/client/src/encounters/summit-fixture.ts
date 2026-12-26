/** R2.4: two arches, a bowl and the quest that opens them, for the unit tests and the trace of the client (no content of the game). */
import type { EncounterGuide, QuestCatalog, WorldGuidePortal } from '@ronnage/content-schema';
import type { EncounterStateMessage } from '@ronnage/protocol';

/** The zone of the traces (`testing/fake-room.ts`), 200 × 200 m. */
export const TEST_SUMMIT_ZONE = 'zone.trace';
export const TEST_ENCOUNTER = 'encounter.flame';
export const TEST_GUARDIAN = 'mob.guardian';
export const TEST_ENCOUNTERS: readonly EncounterGuide[] = [
  {
    id: TEST_ENCOUNTER,
    nameKey: 'encounter.flame.name',
    zone: TEST_SUMMIT_ZONE,
    mob: TEST_GUARDIAN,
    arena: { x: 110, z: 160, radius: 17 },
    object: { model: 'fire_bowl', x: 110, z: 159, useRadiusM: 3 },
    phases: [
      { id: 'memory', nameKey: 'encounter.flame.phase.memory' },
      { id: 'stoking', nameKey: 'encounter.flame.phase.stoking' },
      { id: 'last_breath', nameKey: 'encounter.flame.phase.last_breath' },
    ],
  },
];
export const TEST_PORTALS: WorldGuidePortal[] = [
  {
    ...{ id: 'arch_up', nameKey: 'portal.arch_up.name', x: 90, z: 100, useRadiusM: 3 },
    ...{ arrive: { x: 110, z: 170 }, quest: 'quest.last_ember' },
  },
  {
    ...{ id: 'arch_down', nameKey: 'portal.arch_down.name', x: 110, z: 176, useRadiusM: 3 },
    ...{ arrive: { x: 86, z: 100 }, quest: null },
  },
];
export const TEST_LAST_QUEST: QuestCatalog['quests'][number] = {
  id: 'quest.last_ember',
  category: 'main',
  chapter: 'fire',
  min_level: 1,
  giver: 'npc.reeve',
  turn_in: 'npc.reeve',
  stages: [
    { objectives: [{ id: 'a', kind: 'encounter', encounter: TEST_ENCOUNTER }] },
    { objectives: [{ id: 'b', kind: 'talk', npc: 'npc.reeve' }] },
  ],
  rewards: { xp: 0, sp: 0, currency: 5, items: [] },
};

export const encounterState = (
  over: Partial<EncounterStateMessage> = {},
): EncounterStateMessage => ({
  ...{ id: TEST_ENCOUNTER, mob: 900, phase: 1, phases: 3, remainingMs: 480_000 },
  ...over,
});
