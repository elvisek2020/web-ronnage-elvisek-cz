/**
 * M6 step 0: the read-only parts of the `npc` and `shop` contracts (queries, facts, prices). The
 * scenarios of the commands and systems live in npc.test.ts and shop.test.ts (W1).
 */
import { describe, expect, it } from 'vitest';
import {
  createWorldTestContent,
  createWorldTestSimulation,
  createTestSimulation,
  contextOf,
  spawnWorldPlayer,
  TEST_SHOP_ID,
  TEST_TRADER_ID,
  withTestPeople,
  WORLD_TEST_MODULES,
  WORLD_TEST_ZONE_ID,
} from '../../testing';
import {
  dialogueViewOf,
  isTradingWith,
  npcAt,
  npcModule,
  NpcSession,
  npcSessionOf,
  registerDialogueFacts,
  tradeStateOf,
} from './index';
import { Position } from '../spatial';

function world() {
  const content = withTestPeople(createWorldTestContent(), WORLD_TEST_ZONE_ID);
  const sim = createTestSimulation({ modules: [...WORLD_TEST_MODULES, npcModule], content });
  const player = spawnWorldPlayer(sim, 'char-a', { x: 57, z: 50 });
  return { sim, content, player };
}

const talk = (sim: ReturnType<typeof world>['sim'], player: number, shop: boolean) =>
  sim.world.add(player, NpcSession, { npcId: TEST_TRADER_ID, node: 'first', shop });

describe('npc queries (M6 step 0)', () => {
  it('finds a placed NPC and nothing in a zone without people', () => {
    const { content } = world();
    expect(npcAt(content.zones[WORLD_TEST_ZONE_ID]!, TEST_TRADER_ID)).toMatchObject({ x: 58 });
    expect(npcAt(content.zones[WORLD_TEST_ZONE_ID]!, 'npc.nobody')).toBeUndefined();
    expect(createWorldTestSimulation().content.zones[WORLD_TEST_ZONE_ID]!.npcs).toEqual([]);
  });

  it('shows only the options whose condition holds, also from a second facts provider', () => {
    const { sim, player } = world();
    const ctx = contextOf(sim);
    expect(npcSessionOf(sim.world, player)).toBeUndefined();
    expect(dialogueViewOf(ctx, player)).toBeUndefined();
    talk(sim, player, false);
    const ids = () => dialogueViewOf(ctx, player)?.options.map((option) => option.id);
    expect(ids()).toEqual(['shop', 'news', 'bye']);
    registerDialogueFacts(sim.world, () => ({ level: 5 }));
    expect(ids()).toEqual(['shop', 'news', 'secret', 'bye']);
  });

  it('allows trading only with the open shop of this NPC within the leave range', () => {
    const { sim, content, player } = world();
    const state = (npcId = TEST_TRADER_ID) => tradeStateOf(sim.world, content, player, npcId);
    expect(state()).toBe('no_session');
    talk(sim, player, false);
    expect(state()).toBe('no_session');
    talk(sim, player, true);
    expect(state()).toBe('ok');
    expect(isTradingWith(sim.world, content, player, TEST_TRADER_ID)).toBe(true);
    expect(state('npc.test_keeper')).toBe('no_session');
    sim.world.add(player, Position, { x: 58, z: 56.1, heading: 0 });
    expect(state()).toBe('out_of_range');
    expect(content.npcs[TEST_TRADER_ID]?.shop).toBe(TEST_SHOP_ID);
  });
});
