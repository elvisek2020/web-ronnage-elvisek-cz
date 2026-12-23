import { parseContentBundle } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import {
  createTestContent,
  createTestMap,
  createTestZone,
  TEST_TRADER_ID,
  withTestPeople,
  withTestQuests,
} from './index';

describe('createTestContent', () => {
  it('is a valid content bundle', () => {
    expect(() => parseContentBundle(createTestContent())).not.toThrow();
  });

  it('accepts a zone with a map built by createTestMap', () => {
    const map = createTestMap('map.test_tiny', ['....', '.##.', '....', '....']);
    const zone = createTestZone({ id: 'zone.test_tiny', spawn: { x: 0.25, z: 0.25 }, map });
    const bundle = parseContentBundle(
      createTestContent({ maps: { [map.id]: map }, zones: { [zone.id]: zone } }),
    );
    expect(bundle.zones[zone.id]?.map).toBe('map.test_tiny');
    expect(bundle.maps[map.id]?.nav).toEqual({
      cell_size_m: 0.5,
      cols: 4,
      rows: 4,
      blocked_runs: [5, 2, 9],
    });
  });

  it('stays valid with the M6.1 quests of the test people, whose references all exist', () => {
    const zone = createTestZone({ id: 'zone.test_quests', spawn: { x: 50, z: 50 } });
    const people = withTestPeople(createTestContent({ zones: { [zone.id]: zone } }), zone.id);
    const bundle = parseContentBundle(withTestQuests(people, zone.id, { mob: 'mob.test_wolf' }));
    const { quests, boards, objects, chapters } = bundle.quests!;
    const objectives = [
      ...quests.flatMap((quest) => quest.stages.flatMap((stage) => stage.objectives)),
      ...boards.flatMap((board) => board.contracts.map((contract) => contract.objective)),
    ];
    for (const objective of objectives) {
      if (objective.kind === 'deliver') expect(bundle.items).toHaveProperty([objective.item]);
      if (objective.kind === 'talk') expect(bundle.npcs).toHaveProperty([objective.npc]);
      if (objective.kind === 'use') {
        expect(objects.map((object) => object.id)).toContain(objective.object);
      }
      if (objective.kind === 'visit') {
        expect(bundle.zones[zone.id]?.areas.map((area) => area.id)).toContain(objective.area);
      }
    }
    for (const quest of quests) {
      expect(bundle.npcs).toHaveProperty([quest.giver]);
      if (quest.chapter) expect(chapters.map(({ id }) => id)).toContain(quest.chapter);
      const { items = [], choice = [] } = quest.rewards;
      for (const id of [...items.map(({ item }) => item), ...choice]) {
        expect(bundle.items).toHaveProperty([id]);
      }
    }
  });

  it('stays valid with the M6 people, dialogues and shop', () => {
    const zone = createTestZone({ id: 'zone.test_people', spawn: { x: 50, z: 50 } });
    const content = withTestPeople(createTestContent({ zones: { [zone.id]: zone } }), zone.id);
    const bundle = parseContentBundle(content);
    expect(bundle.zones[zone.id]?.npcs.map((entry) => entry.npc)).toContain(TEST_TRADER_ID);
    for (const npc of Object.values(bundle.npcs)) {
      expect(bundle.dialogues).toHaveProperty([npc.dialogue]);
    }
  });

  it('rejects ragged createTestMap rows', () => {
    expect(() => createTestMap('map.test_bad', ['...', '..'])).toThrow(/equal length/);
  });
});
