/**
 * Scenarios of `npc` (docs/milestones/M6.md §9.1, §15). Given seed 42, the open world test zone with
 * the trader at (58, 50) and the keeper at (50, 62), when a character talks, walks, fights or leaves,
 * then the conversation opens, moves on and ends as the spec says. Never the real game content.
 */
import { describe, expect, it } from 'vitest';
import type { EntityId, SimEvents } from '../../core';
import {
  contextOf,
  createTestMap,
  runTicks,
  TEST_KEEPER_ID,
  TEST_ROUTE_RULES,
  TEST_SHOP_ID,
  TEST_TRADER_ID,
  WORLD_TEST_ZONE_ID,
} from '../../testing';
import { eventsOf } from '../../testing/inventory-fixture';
import { placeDrop, TRADE_SKILLS, tradeWorld, type TradeWorld } from '../../testing/trade-fixture';
import { AutoAttack, COMBAT_COMMANDS } from '../combat';
import { applyEffect } from '../effects';
import { GM_COMMANDS } from '../gm';
import { INVENTORY_COMMANDS } from '../inventory';
import { LOOT_COMMANDS, LootApproach } from '../loot';
import {
  isMoving,
  MOVEMENT_COMMANDS,
  MovePath,
  movementModule,
  setImmobile,
  steerStateOf,
} from '../movement';
import { Player } from '../presence';
import { isSitting, REST_COMMANDS } from '../rest';
import { castingOf, SKILLS_COMMANDS } from '../skills';
import { Position } from '../spatial';
import { TRAVEL_COMMANDS } from '../travel';
import { applyDamage, setEndless } from '../vitals';
import {
  chestStateOf,
  dialogueViewOf,
  NPC_COMMANDS,
  NpcApproach,
  npcSessionOf,
  registerDialogueFacts,
} from './index';

const NEAR = { x: 57, z: 50 };
/** The path search budget of an entity (internal to `movement`). */
const SearchCredit = movementModule.components!.find((def) => def.name.includes('credit'))!;
const TALK = { npcId: TEST_TRADER_ID };

const interact = (world: TradeWorld, actor: EntityId, npcId = TEST_TRADER_ID, seq?: number) =>
  world.run(NPC_COMMANDS.interact, actor, { npcId, ...(seq === undefined ? {} : { seq }) });
const choose = (world: TradeWorld, actor: EntityId, node: string, option: string) =>
  world.run(NPC_COMMANDS.choose, actor, { npcId: TEST_TRADER_ID, node, option });
const closed = (world: TradeWorld) =>
  eventsOf(world.log, 'npc.closed').map((event) => event.reason);
const failures = (world: TradeWorld) => eventsOf(world.log, 'npc.approach_failed');

/** Walks on until the approach is over (at most 15 s). */
function arrive(world: TradeWorld, player: EntityId): void {
  for (let i = 0; i < 150 && world.sim.world.has(player, NpcApproach); i++) world.sim.step();
}

describe('npc.interact', () => {
  it('opens the start node in range, turns the character and tells it once', () => {
    const world = tradeWorld();
    const player = world.spawn('char-a', NEAR);
    expect(interact(world, player)).toEqual({ ok: true });
    expect(npcSessionOf(world.sim.world, player)).toMatchObject({
      npcId: TEST_TRADER_ID,
      node: 'first',
      shop: false,
    });
    expect(world.sim.world.require(player, Position).heading).toBeCloseTo(Math.PI / 2);
    const own = world.log.filter((event) => event.type.startsWith('npc.'));
    expect(own).toEqual([
      {
        type: 'npc.dialogue',
        payload: { entity: player, npcId: TEST_TRADER_ID, node: 'first', first: true },
      },
      { type: 'npc.talked', payload: { entity: player, npcId: TEST_TRADER_ID } },
    ]);
    expect(isMoving(world.sim.world, player)).toBe(false);
  });

  it('walks to an NPC out of range and opens on arrival, echoing seq in the path', () => {
    const world = tradeWorld();
    const player = world.spawn('char-a', { x: 30, z: 50 });
    expect(interact(world, player, TEST_TRADER_ID, 7)).toEqual({ ok: true });
    expect(world.sim.world.get(player, MovePath)).toMatchObject({ by: 'npc', seq: 7 });
    expect(npcSessionOf(world.sim.world, player)).toBeUndefined();
    arrive(world, player);
    expect(npcSessionOf(world.sim.world, player)?.node).toBe('first');
    expect(isMoving(world.sim.world, player)).toBe(false);
    const { x, z } = world.sim.world.require(player, Position);
    expect(Math.hypot(58 - x, 50 - z)).toBeLessThanOrEqual(2.5);
    expect(failures(world)).toEqual([]);
  });

  it('refuses in the order of the contract and changes nothing', () => {
    const world = tradeWorld({ mobAt: { x: 57, z: 52 } });
    const player = world.spawn('char-a', NEAR);
    const ctx = contextOf(world.sim);
    const reason = (payload: unknown, actor: EntityId | null = player) => {
      const result = world.run(NPC_COMMANDS.interact, actor, payload);
      return result.ok ? 'ok' : result.reason;
    };
    expect(reason(TALK, null)).toBe('invalid');
    expect(reason(TALK, world.mob())).toBe('invalid');
    expect(reason({ npcId: 5 })).toBe('invalid');
    expect(reason({ ...TALK, seq: -1 })).toBe('invalid');
    expect(reason({ ...TALK, extra: 1 })).toBe('invalid');
    // Unknown wins over everything the character is doing; prototype keys are no NPCs.
    applyDamage(ctx, player, 1, world.mob());
    expect(reason({ npcId: 'npc.nobody' })).toBe('not_found');
    expect(reason({ npcId: 'constructor' })).toBe('not_found');
    expect(reason(TALK)).toBe('in_combat');
    applyDamage(ctx, player, 10_000, null);
    expect(reason(TALK)).toBe('dead');

    const other = world.spawn('char-b', { x: 20, z: 20 });
    world.sim.world.add(other, Position, { x: 97, z: 50, heading: 0 });
    expect(reason(TALK, other)).toBe('ok');
    world.sim.world.add(other, Position, { x: 98.5, z: 50, heading: 0 });
    expect(reason(TALK, other)).toBe('too_far');
    expect(eventsOf(world.log, 'npc.dialogue')).toEqual([]);
  });

  it('a click on a chest beside a person without one is an ordinary talk (M6.5)', () => {
    const [plain, chest] = [{}, { open: 'chest' }].map((extra) => {
      const world = tradeWorld();
      const player = world.spawn('char-a', NEAR);
      expect(world.run(NPC_COMMANDS.interact, player, { ...TALK, ...extra })).toEqual({ ok: true });
      return [world.log, npcSessionOf(world.sim.world, player)];
    });
    expect(chest).toEqual(plain);
  });

  it('refuses during a waystone channel', () => {
    const world = tradeWorld({ trader: { x: 22, z: 20 } });
    const player = world.spawn('char-a', { x: 21, z: 20 });
    world.run('discovery.restore', null, {
      entity: player,
      waystones: ['east'],
      landmarks: [],
    });
    expect(world.run(TRAVEL_COMMANDS.start, player, { to: 'east' })).toEqual({ ok: true });
    expect(interact(world, player)).toEqual({ ok: false, reason: 'travelling' });
  });

  it('a refusal keeps the running walk and conversation', () => {
    const world = tradeWorld();
    const player = world.spawn('char-a', NEAR);
    interact(world, player);
    world.run(MOVEMENT_COMMANDS.moveTo, player, { x: 57, z: 54 });
    expect(interact(world, player, 'npc.nobody').ok).toBe(false);
    expect(isMoving(world.sim.world, player)).toBe(true);
    expect(npcSessionOf(world.sim.world, player)).toBeDefined();
  });

  it('stops what the character was doing: walk, steering, attack, cast and loot walk', () => {
    const world = tradeWorld({ mobAt: { x: 57, z: 58 } });
    const player = world.spawn('char-a', NEAR);
    const { world: ecs } = world.sim;
    world.run(MOVEMENT_COMMANDS.moveTo, player, { x: 57, z: 60 });
    interact(world, player);
    expect(isMoving(ecs, player)).toBe(false);
    world.run(MOVEMENT_COMMANDS.steer, player, { angle: 0, seq: 3 });
    interact(world, player);
    expect(steerStateOf(ecs, player)?.active).toBe(false);
    world.run(COMBAT_COMMANDS.attack, player, { entityId: world.mob() });
    expect(ecs.has(player, AutoAttack)).toBe(true);
    interact(world, player);
    expect(ecs.has(player, AutoAttack)).toBe(false);
    world.run(SKILLS_COMMANDS.use, player, {
      skillId: TRADE_SKILLS.bolt.id,
      targetId: world.mob(),
    });
    expect(castingOf(ecs, player)).not.toBeNull();
    interact(world, player);
    expect(castingOf(ecs, player)).toBeNull();
    expect(npcSessionOf(ecs, player)).toBeDefined();
    runTicks(world.sim, 20);
    expect(npcSessionOf(ecs, player)).toBeDefined();
  });

  it('a seated character talks in range and stays seated, but has to stand up to walk', () => {
    const world = tradeWorld();
    const player = world.spawn('char-a', NEAR);
    world.run(REST_COMMANDS.sit, player, { sit: true });
    expect(interact(world, player)).toEqual({ ok: true });
    expect(isSitting(world.sim.world, player)).toBe(true);
    expect(interact(world, player, TEST_KEEPER_ID)).toEqual({ ok: false, reason: 'sitting' });
    expect(isSitting(world.sim.world, player)).toBe(true);
    // Sitting down keeps the conversation.
    expect(npcSessionOf(world.sim.world, player)?.npcId).toBe(TEST_TRADER_ID);
  });
});

describe('npc: the walk', () => {
  /** 200 × 200 m; `solid(x, z)` in metres. */
  const mapOf = (solid: (x: number, z: number) => boolean) =>
    createTestMap(
      'map.test_people',
      Array.from({ length: 400 }, (_, row) =>
        Array.from({ length: 400 }, (_unused, col) => (solid(col / 2, row / 2) ? '#' : '.')).join(
          '',
        ),
      ),
    );
  const inside = (v: number, min: number, max: number) => v >= min && v < max;

  it.each([
    {
      name: 'a solid block (blocked)',
      solid: (x: number, z: number) => inside(x, 50, 66) && inside(z, 42, 58),
      reason: 'unreachable',
    },
    {
      name: 'a closed yard (unreachable)',
      solid: (x: number, z: number) =>
        inside(x, 50, 66) && inside(z, 42, 58) && !(inside(x, 52, 64) && inside(z, 44, 56)),
      reason: 'unreachable',
    },
    {
      name: 'a long wall (detour)',
      solid: (x: number) => inside(x, 45, 46),
      gap: true,
      reason: 'too_far',
    },
  ])('$name → $reason', ({ solid, gap, reason }) => {
    const map = mapOf((x, z) => (gap && z >= 195 ? false : solid(x, z)));
    const world = tradeWorld({ map });
    const player = world.spawn('char-a', { x: 35, z: 50 });
    expect(interact(world, player)).toEqual({ ok: false, reason });
    expect(world.sim.world.has(player, NpcApproach)).toBe(false);
  });

  it('an NPC outside the zone is too far, a rooted character is immobile', () => {
    const outside = tradeWorld();
    const player = outside.spawn('char-a', { x: 5, z: 50 });
    // The content schema forbids it; only the refusal of `planMove` is wanted here.
    outside.sim.content.zones[WORLD_TEST_ZONE_ID]!.npcs[0]!.x = -5;
    expect(interact(outside, player)).toEqual({ ok: false, reason: 'too_far' });
    const world = tradeWorld();
    const rooted = world.spawn('char-a', { x: 40, z: 50 });
    setImmobile(world.sim.world, rooted, true, 'effects');
    expect(interact(world, rooted)).toEqual({ ok: false, reason: 'immobile' });
  });

  /** No search credit for `ticks` more ticks. */
  const drain = (world: TradeWorld, player: EntityId, ticks: number) =>
    world.sim.world.add(player, SearchCredit, {
      nodes: 0,
      atMs: world.sim.clock.nowMs + ticks * world.sim.tickMs,
    });

  it('waits three ticks for search credit, then walks', () => {
    const world = tradeWorld();
    const player = world.spawn('char-a', { x: 45, z: 50 });
    drain(world, player, 3);
    expect(interact(world, player, TEST_TRADER_ID, 9)).toEqual({ ok: true });
    expect(isMoving(world.sim.world, player)).toBe(false);
    runTicks(world.sim, 2);
    expect(isMoving(world.sim.world, player)).toBe(false);
    runTicks(world.sim, 1);
    expect(world.sim.world.get(player, MovePath)).toMatchObject({ by: 'npc', seq: 9 });
    arrive(world, player);
    expect(npcSessionOf(world.sim.world, player)).toBeDefined();
  });

  it('gives up after a second without credit', () => {
    const world = tradeWorld();
    const player = world.spawn('char-a', { x: 45, z: 50 });
    drain(world, player, 100);
    expect(interact(world, player, TEST_TRADER_ID, 9)).toEqual({ ok: true });
    runTicks(world.sim, 9);
    expect(failures(world)).toEqual([]);
    runTicks(world.sim, 1);
    expect(failures(world)).toEqual([
      { entity: player, npcId: TEST_TRADER_ID, reason: 'unreachable', seq: 9 },
    ]);
    expect(world.sim.world.has(player, NpcApproach)).toBe(false);
  });

  it('a walk that ended short fails, one hit on the way fails on arrival', () => {
    const world = tradeWorld({ mobAt: { x: 100, z: 100 } });
    const player = world.spawn('char-a', { x: 40, z: 50 });
    interact(world, player, TEST_TRADER_ID, 4);
    world.sim.world.remove(player, MovePath);
    world.sim.step();
    expect(failures(world)).toMatchObject([{ reason: 'unreachable', seq: 4 }]);
    interact(world, player, TEST_TRADER_ID, 5);
    applyDamage(contextOf(world.sim), player, 1, world.mob());
    arrive(world, player);
    expect(failures(world)).toMatchObject([{}, { reason: 'in_combat', seq: 5 }]);
    expect(isMoving(world.sim.world, player)).toBe(false);
    expect(npcSessionOf(world.sim.world, player)).toBeUndefined();
  });

  it.each<[string, (world: TradeWorld, player: EntityId) => void]>([
    ['another walk', (w, p) => w.run(MOVEMENT_COMMANDS.moveTo, p, { x: 30, z: 50 })],
    ['a stop', (w, p) => w.run(MOVEMENT_COMMANDS.stop, p, {})],
    ['steering', (w, p) => w.run(MOVEMENT_COMMANDS.steer, p, { angle: 0, seq: 1 })],
    ['an attack', (w, p) => w.run(COMBAT_COMMANDS.attack, p, { entityId: w.mob() })],
    ['a cast', (w, p) => w.run(SKILLS_COMMANDS.use, p, { skillId: TRADE_SKILLS.mend.id })],
    ['sitting down', (w, p) => w.run(REST_COMMANDS.sit, p, { sit: true })],
    ['a teleport', (w, p) => w.run(GM_COMMANDS.teleport, null, { entity: p, x: 30, z: 60 })],
    ['death', (w, p) => applyDamage(contextOf(w.sim), p, 10_000, null)],
    ['the room', (w, p) => w.run(NPC_COMMANDS.cancel, null, { entity: p })],
  ])('ends silently on %s', (_name, act) => {
    const world = tradeWorld({ mobAt: { x: 38, z: 50 } });
    const player = world.spawn('char-a', { x: 40, z: 50 });
    interact(world, player);
    expect(world.sim.world.has(player, NpcApproach)).toBe(true);
    act(world, player);
    runTicks(world.sim, 80);
    expect(world.sim.world.has(player, NpcApproach)).toBe(false);
    expect(failures(world)).toEqual([]);
    expect(npcSessionOf(world.sim.world, player)).toBeUndefined();
  });

  it('a loot walk and a walk to an NPC replace each other', () => {
    const world = tradeWorld();
    const player = world.spawn('char-a', { x: 40, z: 50 });
    const { world: ecs } = world.sim;
    const drop = placeDrop(world, { x: 40, z: 60 });
    expect(world.run(LOOT_COMMANDS.pickup, player, { lootId: drop })).toEqual({ ok: true });
    expect(ecs.has(player, LootApproach)).toBe(true);
    interact(world, player);
    expect(ecs.has(player, LootApproach)).toBe(false);
    expect(ecs.has(player, NpcApproach)).toBe(true);
    world.run(LOOT_COMMANDS.pickup, player, { lootId: drop });
    expect(ecs.has(player, LootApproach)).toBe(true);
    expect(ecs.has(player, NpcApproach)).toBe(false);
    // Talking in range ends a loot walk without a complaint.
    ecs.add(player, Position, { x: 57, z: 50, heading: 0 });
    interact(world, player);
    runTicks(world.sim, 3);
    expect(ecs.has(player, LootApproach)).toBe(false);
    expect(eventsOf(world.log, 'loot.pickup_failed')).toEqual([]);
  });
});

describe('chests of a keeper (M6.5)', () => {
  const RULES = {
    ...{ enabled: true, own_slots: 48, shared_slots: 48, shared_put_min_level: 5 },
    ...{ ledger_burst: 240, ledger_per_s: 4 },
  };
  /** The trader keeps the chests, unless `off` takes something of it away. */
  const keeperWorld = (off: 'nothing' | 'the switch' | 'the rules' | 'the flag' = 'nothing') =>
    tradeWorld({
      tweak(content) {
        const trader = content.npcs[TEST_TRADER_ID]!;
        const nodes = Object.entries(content.dialogues['dialogue.test_trader']!.nodes);
        const row = { id: 'chest', kind: 'chest', text_key: 'npc_text.test.chest' } as const;
        const { chest: _none, ...balance } = content.balance;
        const chest = off === 'the switch' ? { ...RULES, enabled: false } : RULES;
        return {
          ...content,
          balance: off === 'the rules' ? balance : { ...balance, chest },
          npcs: {
            ...content.npcs,
            ...(off !== 'the flag' && { [TEST_TRADER_ID]: { ...trader, chest: true as const } }),
          },
          dialogues: {
            ...content.dialogues,
            'dialogue.test_trader': {
              ...content.dialogues['dialogue.test_trader']!,
              nodes: Object.fromEntries(
                nodes.map(([id, node]) => [id, { ...node, options: [row, ...node.options] }]),
              ),
            },
          },
        };
      },
    });
  const straight = (world: TradeWorld, player: EntityId, seq = 1) =>
    world.run(NPC_COMMANDS.interact, player, { ...TALK, seq, open: 'chest' });
  const options = (world: TradeWorld, player: EntityId) =>
    dialogueViewOf(contextOf(world.sim), player)?.options.map(({ id }) => id);
  const state = (world: TradeWorld, player: EntityId, npcId = TEST_TRADER_ID) =>
    chestStateOf(world.sim.world, world.sim.content, player, npcId);

  it('open by a row of the talk until it ends', () => {
    const world = keeperWorld();
    const player = world.spawn('char-a', NEAR);
    interact(world, player);
    expect(options(world, player)).toEqual(['chest', 'shop', 'news', 'bye']);
    expect(state(world, player)).toBe('no_session');
    expect(choose(world, player, 'first', 'chest')).toEqual({ ok: true });
    expect(eventsOf(world.log, 'npc.chest_opened')).toEqual([
      { entity: player, npcId: TEST_TRADER_ID, first: false },
    ]);
    expect([state(world, player), state(world, player, TEST_KEEPER_ID)]).toEqual([
      'ok',
      'no_session',
    ]);
    // Other nodes keep them, the shop stays closed.
    choose(world, player, 'first', 'news');
    expect(npcSessionOf(world.sim.world, player)).toMatchObject({ chest: true, shop: false });
    world.sim.world.add(player, Position, { x: 51, z: 50, heading: 0 });
    expect(state(world, player)).toBe('out_of_range');
    world.sim.step();
    expect([closed(world), state(world, player)]).toEqual([['left'], 'no_session']);
  });

  it('open straight away without a word: the walk is the same, the first greeting is still to come', () => {
    const world = keeperWorld();
    const player = world.spawn('char-a', { x: 40, z: 50 });
    expect(straight(world, player, 7)).toEqual({ ok: true });
    expect(world.sim.world.get(player, MovePath)).toMatchObject({ by: 'npc', seq: 7 });
    arrive(world, player);
    expect(eventsOf(world.log, 'npc.chest_opened')).toEqual([
      { entity: player, npcId: TEST_TRADER_ID, first: true },
    ]);
    expect(eventsOf(world.log, 'npc.dialogue')).toEqual([]);
    expect(eventsOf(world.log, 'npc.talked')).toEqual([]);
    expect([state(world, player), isMoving(world.sim.world, player)]).toEqual(['ok', false]);
    // Another click on the chest: still not a word.
    straight(world, player);
    expect(eventsOf(world.log, 'npc.talked')).toEqual([]);
    interact(world, player);
    expect(eventsOf(world.log, 'npc.talked')).toHaveLength(1);
    expect(eventsOf(world.log, 'npc.dialogue')).toMatchObject([{ node: 'first', first: true }]);
    // The talk began anew, so the chests are closed again, like the shop.
    expect(state(world, player)).toBe('no_session');
    expect(closed(world)).toEqual([]);
    // The chest clicked in the middle of a talk, and back: one talk.
    straight(world, player);
    interact(world, player);
    expect(eventsOf(world.log, 'npc.talked')).toHaveLength(1);
    straight(world, player);
    world.run(NPC_COMMANDS.close, player, {});
    interact(world, player);
    expect(eventsOf(world.log, 'npc.dialogue').at(-1)).toMatchObject({ node: 'again' });
  });

  it('a walk that waits for the path search still opens the chests', () => {
    const world = keeperWorld();
    const player = world.spawn('char-a', { x: 40, z: 50 });
    straight(world, player);
    const walk = world.sim.world.require(player, NpcApproach);
    world.sim.world.add(player, NpcApproach, { ...walk, retryUntilMs: 10_000 });
    arrive(world, player);
    expect(eventsOf(world.log, 'npc.chest_opened')).toHaveLength(1);
  });

  it('opening them ends a walk to a drop without a complaint, as talking does', () => {
    const world = keeperWorld();
    const player = world.spawn('char-a', NEAR);
    const drop = placeDrop(world, { x: 57, z: 40 });
    world.run(LOOT_COMMANDS.pickup, player, { lootId: drop });
    expect(world.sim.world.has(player, LootApproach)).toBe(true);
    straight(world, player);
    runTicks(world.sim, 3);
    expect(world.sim.world.has(player, LootApproach)).toBe(false);
    expect(eventsOf(world.log, 'loot.pickup_failed')).toEqual([]);
    expect(state(world, player)).toBe('ok');
  });

  it.each(['the switch', 'the rules', 'the flag'] as const)(
    'without %s there is no row, and a click on a chest is an ordinary talk',
    (off) => {
      const world = keeperWorld(off);
      const player = world.spawn('char-a', NEAR);
      expect(straight(world, player)).toEqual({ ok: true });
      expect(options(world, player)).toEqual(['shop', 'news', 'bye']);
      expect(choose(world, player, 'first', 'chest')).toEqual({ ok: false, reason: 'invalid' });
      expect(npcSessionOf(world.sim.world, player)?.node).toBe('first');
      expect(eventsOf(world.log, 'npc.dialogue')).toHaveLength(1);
      expect(eventsOf(world.log, 'npc.chest_opened')).toEqual([]);
    },
  );

  it('a bot has none', () => {
    const world = keeperWorld();
    const bot = world.spawn('char-a', NEAR);
    const player = world.sim.world.require(bot, Player);
    world.sim.world.add(bot, Player, { ...player, bot: true });
    straight(world, bot);
    expect(options(world, bot)).toEqual(['shop', 'news', 'bye']);
    expect(eventsOf(world.log, 'npc.chest_opened')).toEqual([]);
  });
});

describe('npc.choose and npc.close', () => {
  it('follows goto, opens the shop and ends; the shop stays open over other nodes', () => {
    const world = tradeWorld();
    const player = world.spawn('char-a', NEAR);
    interact(world, player);
    expect(choose(world, player, 'first', 'shop')).toEqual({ ok: true });
    expect(eventsOf(world.log, 'npc.shop_opened')).toEqual([
      { entity: player, npcId: TEST_TRADER_ID, shopId: TEST_SHOP_ID },
    ]);
    expect(choose(world, player, 'first', 'news')).toEqual({ ok: true });
    expect(npcSessionOf(world.sim.world, player)).toMatchObject({ node: 'news', shop: true });
    expect(eventsOf(world.log, 'npc.dialogue').at(-1)).toMatchObject({
      node: 'news',
      first: false,
    });
    expect(choose(world, player, 'news', 'bye')).toEqual({ ok: true });
    expect(closed(world)).toEqual(['ended']);
    expect(eventsOf(world.log, 'npc.option_chosen').map((event) => event.option)).toEqual([
      'shop',
      'news',
      'bye',
    ]);
    expect(eventsOf(world.log, 'npc.talked')).toHaveLength(1);
  });

  it('refuses a stale node, a foreign NPC, a hidden and an unknown option', () => {
    const world = tradeWorld();
    const player = world.spawn('char-a', NEAR);
    const invalid = { ok: false, reason: 'invalid' };
    expect(choose(world, player, 'first', 'news')).toEqual(invalid);
    interact(world, player);
    expect(choose(world, player, 'again', 'news')).toEqual(invalid);
    expect(choose(world, player, 'first', 'secret')).toEqual(invalid);
    expect(choose(world, player, 'first', 'nothing')).toEqual(invalid);
    expect(choose(world, player, 'constructor', 'news')).toEqual(invalid);
    expect(
      world.run(NPC_COMMANDS.choose, player, {
        npcId: TEST_KEEPER_ID,
        node: 'hello',
        option: 'bye',
      }),
    ).toEqual(invalid);
    expect(npcSessionOf(world.sim.world, player)?.node).toBe('first');
    expect(eventsOf(world.log, 'npc.option_chosen')).toEqual([]);
  });

  it('shows an option once its condition holds, also from a second facts provider', () => {
    const world = tradeWorld();
    const veteran = world.spawn('char-a', NEAR, { level: 5 });
    interact(world, veteran);
    expect(choose(world, veteran, 'first', 'secret')).toEqual({ ok: true });
    const novice = world.spawn('char-b', NEAR);
    registerDialogueFacts(world.sim.world, (_ctx, entity) =>
      entity === novice ? { level: 9 } : {},
    );
    interact(world, novice);
    expect(choose(world, novice, 'first', 'secret')).toEqual({ ok: true });
  });

  it('close and cancel are fine without a conversation; cancel is the room’s', () => {
    const world = tradeWorld();
    const player = world.spawn('char-a', NEAR);
    expect(world.run(NPC_COMMANDS.close, player, {})).toEqual({ ok: true });
    expect(world.run(NPC_COMMANDS.cancel, null, { entity: player })).toEqual({ ok: true });
    expect(world.run(NPC_COMMANDS.cancel, null, { entity: 9999 })).toEqual({ ok: true });
    expect(world.run(NPC_COMMANDS.cancel, player, { entity: player })).toEqual({
      ok: false,
      reason: 'forbidden',
    });
    expect(world.run(NPC_COMMANDS.cancel, null, {})).toEqual({ ok: false, reason: 'invalid' });
    interact(world, player);
    world.run(NPC_COMMANDS.close, player, {});
    interact(world, player);
    world.run(NPC_COMMANDS.cancel, null, { entity: player });
    expect(closed(world)).toEqual(['ended', 'cancelled']);
  });

  it('a conversation with another NPC replaces the first; the same one restarts untold', () => {
    const world = tradeWorld({ keeper: { x: 57, z: 51 } });
    const player = world.spawn('char-a', NEAR);
    interact(world, player);
    choose(world, player, 'first', 'shop');
    interact(world, player);
    expect(npcSessionOf(world.sim.world, player)).toMatchObject({ node: 'again', shop: false });
    expect(closed(world)).toEqual([]);
    interact(world, player, TEST_KEEPER_ID);
    expect(eventsOf(world.log, 'npc.closed')).toEqual([
      { entity: player, npcId: TEST_TRADER_ID, reason: 'ended' },
    ]);
    expect(eventsOf(world.log, 'npc.talked').map((event) => event.npcId)).toEqual([
      TEST_TRADER_ID,
      TEST_KEEPER_ID,
    ]);
  });
});

describe('npc: first visit', () => {
  it('holds during the first conversation, not later, and survives leaving the zone', () => {
    const world = tradeWorld();
    const trader = world.sim.content.dialogues['dialogue.test_trader'];
    trader!.nodes.first!.options = [
      { id: 'hello', kind: 'end', text_key: 'npc_text.test.bye', when: { first_visit: true } },
      ...trader!.nodes.first!.options.slice(0, 5),
    ];
    const player = world.spawn('char-a', NEAR);
    interact(world, player);
    const view = dialogueViewOf(contextOf(world.sim), player);
    expect(view?.options.map((option) => option.id)).toContain('hello');
    expect(choose(world, player, 'first', 'hello')).toEqual({ ok: true });
    interact(world, player);
    expect(npcSessionOf(world.sim.world, player)?.node).toBe('again');
    world.leave('char-a');
    const back = world.spawn('char-a', NEAR);
    interact(world, back);
    expect(npcSessionOf(world.sim.world, back)?.node).toBe('again');
    const other = world.spawn('char-b', NEAR);
    interact(world, other);
    expect(npcSessionOf(world.sim.world, other)?.node).toBe('first');
  });
});

describe('npc: long walks (M4.15)', () => {
  it('a conversation ends the whole walk, not only its leg', () => {
    const route = { ...TEST_ROUTE_RULES, direct_length_m: 10, leg_min_m: 8, refill_min_m: 4 };
    const world = tradeWorld({ movement: { route } });
    const player = world.spawn('char-a', NEAR);
    world.run(MOVEMENT_COMMANDS.moveTo, player, { x: 8, z: 50, seq: 1 });
    expect(world.sim.world.get(player, MovePath)?.route).toBeDefined();
    expect(interact(world, player, TEST_TRADER_ID, 2)).toEqual({ ok: true });
    const at = world.sim.world.require(player, Position);
    runTicks(world.sim, 30);
    expect(world.sim.world.get(player, MovePath)).toBeUndefined();
    expect(world.sim.world.require(player, Position)).toEqual(at);
    expect(npcSessionOf(world.sim.world, player)?.node).toBe('first');
  });

  it('a walk to a person takes the place of a long walk', () => {
    const route = { ...TEST_ROUTE_RULES, direct_length_m: 10, leg_min_m: 8, refill_min_m: 4 };
    const world = tradeWorld({ movement: { route } });
    const player = world.spawn('char-a', { x: 40, z: 50 });
    world.run(MOVEMENT_COMMANDS.moveTo, player, { x: 8, z: 50, seq: 1 });
    interact(world, player, TEST_TRADER_ID, 2);
    expect(world.sim.world.get(player, MovePath)).toMatchObject({ by: 'npc', seq: 2 });
    expect(world.sim.world.get(player, MovePath)?.route).toBeUndefined();
    arrive(world, player);
    expect(npcSessionOf(world.sim.world, player)?.node).toBe('first');
    expect(isMoving(world.sim.world, player)).toBe(false);
  });
});

describe('npc: what ends a conversation', () => {
  const hit: Omit<SimEvents['combat.attack_resolved'], 'src' | 'dst'> = {
    dmg: 3,
    crit: false,
    miss: false,
    killed: false,
  };

  it.each<[string, string, (world: TradeWorld, player: EntityId) => void]>([
    [
      'a hit',
      'attacked',
      (w, p) => w.sim.bus.emit('combat.attack_resolved', { ...hit, src: w.mob(), dst: p }),
    ],
    [
      'a miss',
      'attacked',
      (w, p) =>
        w.sim.bus.emit('combat.attack_resolved', {
          ...hit,
          dmg: 0,
          miss: true,
          src: w.mob(),
          dst: p,
        }),
    ],
    ['damage', 'attacked', (w, p) => applyDamage(contextOf(w.sim), p, 1, w.mob())],
    [
      'a hostile effect',
      'attacked',
      (w, p) =>
        applyEffect(contextOf(w.sim), p, {
          skillId: TRADE_SKILLS.jab.id,
          index: 0,
          kind: 'debuff',
          source: w.mob(),
          durationMs: 1000,
          modifiers: [{ stat: 'patk', factor: 0.9 }],
          root: false,
          perTick: 0,
          ticks: 0,
          intervalMs: 0,
        }),
    ],
    ['a deadly hit', 'died', (w, p) => applyDamage(contextOf(w.sim), p, 10_000, w.mob())],
    ['an own attack', 'action', (w, p) => w.run(COMBAT_COMMANDS.attack, p, { entityId: w.mob() })],
    [
      'an own skill on an enemy',
      'action',
      (w, p) => w.run(SKILLS_COMMANDS.use, p, { skillId: TRADE_SKILLS.jab.id, targetId: w.mob() }),
    ],
    [
      'an own cast at an enemy',
      'action',
      (w, p) => w.run(SKILLS_COMMANDS.use, p, { skillId: TRADE_SKILLS.bolt.id, targetId: w.mob() }),
    ],
    [
      'a teleport away',
      'left',
      (w, p) => w.run(GM_COMMANDS.teleport, null, { entity: p, x: 20, z: 20 }),
    ],
  ])('%s → %s', (_name, reason, act) => {
    const world = tradeWorld({ mobAt: { x: 57, z: 52 } });
    const player = world.spawn('char-a', NEAR);
    interact(world, player);
    act(world, player);
    world.sim.step();
    expect(closed(world)).toEqual([reason]);
    expect(npcSessionOf(world.sim.world, player)).toBeUndefined();
  });

  it('hits a character of the staff test mode ignores keep it (M4.15)', () => {
    const world = tradeWorld({ mobAt: { x: 57, z: 52 } });
    const player = world.spawn('char-a', NEAR);
    interact(world, player);
    setEndless(contextOf(world.sim), player, true);
    world.sim.bus.emit('combat.attack_resolved', { ...hit, src: world.mob(), dst: player });
    applyDamage(contextOf(world.sim), player, 10_000, world.mob());
    world.sim.step();
    expect(closed(world)).toEqual([]);
    setEndless(contextOf(world.sim), player, false);
    applyDamage(contextOf(world.sim), player, 1, world.mob());
    expect(closed(world)).toEqual(['attacked']);
  });

  it('walking away ends it beyond 6 m, not before', () => {
    const world = tradeWorld();
    const player = world.spawn('char-a', { x: 56, z: 50 });
    interact(world, player);
    world.run(MOVEMENT_COMMANDS.moveTo, player, { x: 40, z: 50 });
    for (let i = 0; i < 60 && npcSessionOf(world.sim.world, player); i++) {
      const { x } = world.sim.world.require(player, Position);
      expect(58 - x).toBeLessThanOrEqual(6);
      world.sim.step();
    }
    expect(closed(world)).toEqual(['left']);
    expect(58 - world.sim.world.require(player, Position).x).toBeLessThan(6.6);
  });

  it('a skill on itself, a potion, sitting and equipping keep it', () => {
    const world = tradeWorld();
    const player = world.spawn('char-a', NEAR, {
      inventory: {
        revision: 1,
        currency: 0,
        items: [
          { slot: 'bag:0', instanceId: 'cap', itemId: 'item.trade_cap', qty: 1 },
          { slot: 'bag:1', instanceId: 'draught', itemId: 'item.trade_draught', qty: 1 },
        ],
      },
    });
    interact(world, player);
    world.run(SKILLS_COMMANDS.use, player, { skillId: TRADE_SKILLS.mend.id });
    runTicks(world.sim, 12);
    world.run(INVENTORY_COMMANDS.equip, player, { instanceId: 'cap' });
    runTicks(world.sim, 2);
    world.run(REST_COMMANDS.sit, player, { sit: true });
    runTicks(world.sim, 5);
    expect(closed(world)).toEqual([]);
    expect(npcSessionOf(world.sim.world, player)).toBeDefined();
  });

  it('leaving the zone drops it without an event', () => {
    const world = tradeWorld();
    const player = world.spawn('char-a', NEAR);
    interact(world, player);
    world.leave('char-a');
    expect(closed(world)).toEqual([]);
    expect(npcSessionOf(world.sim.world, player)).toBeUndefined();
  });
});

it('npc: the same commands give the same reports', () => {
  const play = () => {
    const world = tradeWorld({ mobAt: { x: 62, z: 50 } });
    const player = world.spawn('char-a', { x: 30, z: 40 });
    interact(world, player, TEST_TRADER_ID, 1);
    arrive(world, player);
    choose(world, player, 'first', 'shop');
    world.run(COMBAT_COMMANDS.attack, player, { entityId: world.mob() });
    runTicks(world.sim, 40);
    return JSON.stringify(world.log);
  };
  expect(play()).toBe(play());
});
