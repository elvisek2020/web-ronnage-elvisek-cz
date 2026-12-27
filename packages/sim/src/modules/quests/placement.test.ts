/**
 * P4 (docs/milestones/T2.md §7.1, 5, `zone.npcs[].when`): given a keeper who stands at the well until a quest is done, then nowhere, and beside the gate
 * after another one, when two characters look for him, then each finds him where its own story has put him.
 */
import type { ContentBundle } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import type { EntityId } from '../../core';
import { contextOf, runTicks, TEST_KEEPER_ID, WORLD_TEST_ZONE_ID } from '../../testing';
import { questWorld, type QuestWorld } from '../../testing/quest-world';
import { chestStateOf, NPC_COMMANDS, npcSessionOf, placeFor } from '../npc';
import { QUESTS_COMMANDS } from './index';

const WELL = { x: 52, z: 50 };
const GATE = { x: 60, z: 50 };
const GOES = 'quest.test_herbs';
const COMES = 'quest.test_talk';

function change(content: ContentBundle): ContentBundle {
  const zone = content.zones[WORLD_TEST_ZONE_ID]!;
  const keeper = zone.npcs.find(({ npc }) => npc === TEST_KEEPER_ID)!;
  return {
    ...content,
    zones: {
      ...content.zones,
      [zone.id]: {
        ...zone,
        npcs: [
          ...zone.npcs.filter((one) => one !== keeper),
          { ...keeper, ...WELL, when: { quest_open: GOES } },
          { ...keeper, ...GATE, when: { quest_done: COMES } },
        ],
      },
    },
  };
}
const start = () => questWorld({ change });
const whereFor = (world: QuestWorld, entity: EntityId) => {
  const place = placeFor(contextOf(world.sim), entity, TEST_KEEPER_ID);
  return place && { x: place.x, z: place.z };
};
const talk = (world: QuestWorld, entity: EntityId) =>
  world.run(NPC_COMMANDS.interact, entity, { npcId: TEST_KEEPER_ID });

describe('a person with `when`', () => {
  it('stands where the finished quests of each character say, a closed log shows the beginning', () => {
    const world = start();
    const closed = world.spawn('closed', { x: 51, z: 51 });
    const early = world.join('early');
    const between = world.join('between', { rows: { done: [GOES] } });
    const late = world.join('late', { at: { x: 60, z: 51 }, rows: { done: [GOES, COMES] } });
    expect([closed, early, between, late].map((one) => whereFor(world, one))).toEqual([
      WELL,
      WELL,
      undefined,
      GATE,
    ]);
    expect(talk(world, early)).toEqual({ ok: true });
    expect(talk(world, between)).toEqual({ ok: false, reason: 'not_found' });
    expect(talk(world, late)).toEqual({ ok: true });
    expect(npcSessionOf(world.sim.world, late)?.npcId).toBe(TEST_KEEPER_ID);
    runTicks(world.sim, 5);
    expect(npcSessionOf(world.sim.world, late)).toBeDefined();
    expect(chestStateOf(world.sim.world, world.sim.content, between, TEST_KEEPER_ID)).toBe(
      'no_session',
    );
  });

  it('walks to where he stands for this character', () => {
    const world = start();
    const late = world.join('late', { rows: { done: [GOES, COMES] }, at: { x: 70, z: 50 } });
    expect(talk(world, late)).toEqual({ ok: true });
    runTicks(world.sim, 40);
    expect(npcSessionOf(world.sim.world, late)?.npcId).toBe(TEST_KEEPER_ID);
  });

  it('a hand-in that sends him away ends the talk before anybody hears that the quest is done', () => {
    const world = start();
    const progress = {
      questId: GOES,
      period: '',
      stage: 0,
      counts: { a: 2 },
      points: { a: [0, 1] },
    };
    const hero = world.join('hero', { rows: { active: [progress] } });
    expect(talk(world, hero)).toEqual({ ok: true });
    expect(
      world.run(QUESTS_COMMANDS.turnIn, hero, { npcId: TEST_KEEPER_ID, questId: GOES }),
    ).toEqual({ ok: true });
    runTicks(world.sim, 5);
    const told = world.log
      .map(({ type }) => type)
      .filter((type) => type === 'npc.closed' || type === 'quests.completed');
    expect(told).toEqual(['npc.closed', 'quests.completed']);
    expect(whereFor(world, hero)).toBeUndefined();
  });
});
