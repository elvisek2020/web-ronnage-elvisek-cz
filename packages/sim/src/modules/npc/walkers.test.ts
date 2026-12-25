/**
 * M6.5 (ADR 0085, docs/modules/walkers.md): somebody who walks while characters talk to her, trade, hand in a quest and
 * leave. Given the carter of `npc-fixture.ts`: 60 m of road along z = 80 at 2 m/s, east at 0:10 and 3:20 of the day, back
 * at 1:40 and 5:00. Without `npc.world_clock` the world time is the time of the simulation.
 */
import type { Invasion, NpcWalkRules } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import { createRng, type EntityId, type SimEvents } from '../../core';
import {
  contextOf,
  runTicks,
  TEST_TRADER_ID,
  TEST_WALK_PLAN,
  TEST_WALKER_ID,
  withTestWalker,
  WORLD_TEST_ZONE_ID,
} from '../../testing';
import { TEST_RAID } from '../../testing/events-fixture';
import { eventsOf } from '../../testing/inventory-fixture';
import { questWorld } from '../../testing/quest-world';
import { tradeWorld, type TradeWorld, type TradeWorldOptions } from '../../testing/trade-fixture';
import { inventorySnapshotOf } from '../inventory';
import { MOVEMENT_COMMANDS } from '../movement';
import { Player } from '../presence';
import { QUESTS_COMMANDS } from '../quests';
import { SHOP_COMMANDS } from '../shop';
import { Position } from '../spatial';
import { applyDamage } from '../vitals';
import {
  NPC_COMMANDS,
  NPC_WALK_COMMANDS,
  NpcApproach,
  npcSessionOf,
  placeOf,
  tradeStateOf,
  walkerPoseOf,
  walkersOf,
  worldMsOf,
} from './index';

const WALKER = TEST_WALKER_ID;
/** Beside the road, 2 m from it. */
const BESIDE = (x: number) => ({ x, z: 82 });

const roadWorld = (rules: Partial<NpcWalkRules> = {}, options: TradeWorldOptions = {}) =>
  tradeWorld({
    ...options,
    tweak: (content) => {
      const walking = withTestWalker(content, WORLD_TEST_ZONE_ID, rules);
      return options.tweak?.(walking) ?? walking;
    },
  });

/** It is `s` seconds after midnight in this step (one step). */
const setClock = (world: TradeWorld, s: number) =>
  world.run(NPC_WALK_COMMANDS.worldClock, null, { epochMs: s * 1000 });
const interact = (world: TradeWorld, actor: EntityId, seq = 1, npcId = WALKER) =>
  world.run(NPC_COMMANDS.interact, actor, { npcId, seq });
const close = (world: TradeWorld, actor: EntityId) => world.run(NPC_COMMANDS.close, actor, {});
const poseOf = (world: TradeWorld) => walkerPoseOf(world.sim.world, WALKER)!;
const stateOf = (world: TradeWorld) => walkersOf(world.sim.world)[0]!;
const seconds = (world: TradeWorld, s: number) => void runTicks(world.sim, Math.round(s * 10));
const closed = (world: TradeWorld) => eventsOf(world.log, 'npc.closed').map(({ reason }) => reason);
const nodes = (world: TradeWorld) => eventsOf(world.log, 'npc.dialogue').map(({ node }) => node);
const changes = (world: TradeWorld) => eventsOf(world.log, 'npc.walker_changed').length;
const ON_TIME = { npcId: WALKER, delayMs: 0, heldAtMs: null };

/** At `s` seconds a character stands 2 m beside the carter, who walks. */
function meeting(s = 20, rules: Partial<NpcWalkRules> = {}, options: TradeWorldOptions = {}) {
  const world = roadWorld(rules, options);
  const player = world.spawn('char-a', BESIDE(20 + 2 * (s - 10)));
  setClock(world, s);
  return { world, player };
}

describe('somebody who walks', () => {
  it('goes by the timetable; everybody else and the content stay as they are', () => {
    const world = roadWorld();
    const { world: ecs, content } = world.sim;
    const zone = content.zones[WORLD_TEST_ZONE_ID]!;
    expect(walkersOf(ecs)).toEqual([ON_TIME]);
    seconds(world, 5);
    expect(poseOf(world)).toMatchObject({ x: 20, z: 80, stop: 'west', moving: false });
    seconds(world, 15);
    expect(worldMsOf(world.sim)).toBe(20_000);
    expect(placeOf(ecs, zone, WALKER)).toEqual({ ...zone.npcs.at(-1)!, x: 40, z: 80 });
    expect(placeOf(ecs, zone, TEST_TRADER_ID)).toBe(zone.npcs[0]);
    expect(placeOf(ecs, zone, 'npc.nobody')).toBeUndefined();
    expect(walkerPoseOf(ecs, TEST_TRADER_ID)).toBeUndefined();
    seconds(world, 30);
    expect(poseOf(world)).toMatchObject({ x: 80, stop: 'east' });
    expect(changes(world)).toBe(0);
  });

  it('stands in the very tick of an accepted click, at the place it was opened at, and goes on from there', () => {
    const { world, player } = meeting();
    expect(interact(world, player)).toEqual({ ok: true });
    const at = poseOf(world);
    expect(at).toMatchObject({ z: 80, moving: false, stop: null });
    expect(at.x).toBeCloseTo(40.2);
    expect(stateOf(world)).toEqual({ npcId: WALKER, delayMs: 0, heldAtMs: 20_100 });
    expect(nodes(world)).toEqual(['road']);
    seconds(world, 30);
    expect(poseOf(world)).toEqual(at);
    close(world, player);
    expect(poseOf(world)).toMatchObject({ x: at.x });
    expect(stateOf(world)).toMatchObject({ delayMs: 30_100, heldAtMs: null });
    world.sim.step();
    expect(poseOf(world).x).toBeCloseTo(at.x + 0.2);
    expect(changes(world)).toBe(2);
  });

  it('waits while a character comes from afar, and the walk leads to where she stands', () => {
    const { world, player } = meeting(20);
    world.sim.world.add(player, Position, { x: 40, z: 115, heading: 0 });
    expect(interact(world, player, 7)).toEqual({ ok: true });
    const at = poseOf(world);
    seconds(world, 4);
    expect(poseOf(world)).toEqual(at);
    expect(world.sim.world.has(player, NpcApproach)).toBe(true);
    seconds(world, 4);
    expect(nodes(world)).toEqual(['road']);
    const { x, z } = world.sim.world.require(player, Position);
    expect(Math.hypot(at.x - x, at.z - z)).toBeLessThanOrEqual(2.5);
    seconds(world, 60);
    expect([closed(world), poseOf(world)]).toEqual([[], at]);
  });

  it('goes on when the walk to her is dropped or fails, a hold lasts a second', () => {
    const { world, player } = meeting(20);
    world.sim.world.add(player, Position, { x: 40, z: 115, heading: 0 });
    interact(world, player, 7);
    world.run(MOVEMENT_COMMANDS.stop, player, {});
    expect(stateOf(world).heldAtMs).not.toBeNull();
    seconds(world, 0.8);
    expect(stateOf(world).heldAtMs).not.toBeNull();
    world.sim.step();
    expect(stateOf(world)).toEqual({ npcId: WALKER, delayMs: 1000, heldAtMs: null });
    expect(eventsOf(world.log, 'npc.approach_failed')).toEqual([]);
  });

  it('is held by everybody who talks to her, until the last one is gone', () => {
    const { world, player } = meeting(20);
    const other = world.spawn('char-b', BESIDE(41));
    interact(world, player);
    seconds(world, 5);
    interact(world, other);
    close(world, player);
    seconds(world, 5);
    expect(stateOf(world).heldAtMs).not.toBeNull();
    // Leaving the zone ends a talk without an event.
    world.leave('char-b');
    expect(stateOf(world).heldAtMs).toBeNull();
  });

  it('a hit ends the talk and she goes on', () => {
    const { world, player } = meeting(20, {}, { mobAt: { x: 150, z: 150 } });
    interact(world, player);
    seconds(world, 2);
    applyDamage(contextOf(world.sim), player, 1, world.mob());
    world.sim.step();
    expect([closed(world), stateOf(world).heldAtMs]).toEqual([['attacked'], null]);
  });
});

describe('patience', () => {
  it('after three minutes all talks end with walked_on and nobody can stop her on the road for a minute', () => {
    const { world, player } = meeting(20);
    const other = world.spawn('char-b', { x: 40, z: 115 });
    interact(world, player);
    seconds(world, 179.5);
    interact(world, other, 9);
    const at = poseOf(world);
    expect(closed(world)).toEqual([]);
    seconds(world, 0.4);
    expect(closed(world)).toEqual(['walked_on']);
    // Who was still on the way stops and hears why.
    expect(eventsOf(world.log, 'npc.approach_failed')).toEqual([
      { entity: other, npcId: WALKER, reason: 'walking_on', seq: 9 },
    ]);
    expect(world.sim.world.has(other, NpcApproach)).toBe(false);
    expect(stateOf(world)).toEqual({ npcId: WALKER, delayMs: 180_000, heldAtMs: null });
    expect(poseOf(world).x).toBeCloseTo(at.x);
    expect(interact(world, player)).toEqual({ ok: false, reason: 'walking_on' });
    expect(interact(world, player, 1, TEST_TRADER_ID)).toEqual({ ok: true });
    seconds(world, 5);
    expect(poseOf(world)).toMatchObject({ moving: true });
    // Too far is said first, as everywhere.
    world.sim.world.add(player, Position, { x: 190, z: 190, heading: 0 });
    expect(interact(world, player)).toEqual({ ok: false, reason: 'too_far' });
  });

  it('can be talked to again at the next stop, and on the road when the minute is over', () => {
    const { world, player } = meeting(20, { hold_pause_s: 5 });
    interact(world, player);
    seconds(world, 180);
    expect(closed(world)).toEqual(['walked_on']);
    seconds(world, 4.8);
    const beside = () =>
      world.sim.world.add(player, Position, { ...BESIDE(poseOf(world).x), heading: 0 });
    beside();
    expect(interact(world, player).ok).toBe(false);
    seconds(world, 0.2);
    beside();
    expect(interact(world, player)).toEqual({ ok: true });

    const stop = meeting(38);
    interact(stop.world, stop.player);
    seconds(stop.world, 180);
    seconds(stop.world, 3);
    expect(poseOf(stop.world)).toMatchObject({ stop: 'east' });
    expect(interact(stop.world, stop.player)).toEqual({ ok: true });
    seconds(stop.world, 1);
    expect(nodes(stop.world)).toEqual(['road', 'east']);
  });

  it('far too late she does not stop on the road at all until she has caught up', () => {
    const { world, player } = meeting(20, { late_max_s: 30, hold_pause_s: 1 });
    interact(world, player);
    seconds(world, 40);
    close(world, player);
    expect(stateOf(world).delayMs).toBe(40_100);
    seconds(world, 3);
    expect(interact(world, player)).toEqual({ ok: false, reason: 'walking_on' });
    seconds(world, 20);
    // Arrived 40 s late at a stay of 60 s: on time again.
    expect([poseOf(world).stop, stateOf(world).delayMs]).toEqual(['east', 0]);
    world.sim.world.add(player, Position, { ...BESIDE(80), heading: 0 });
    expect(interact(world, player)).toEqual({ ok: true });
  });
});

describe('at a stop', () => {
  it('a talk is no hold until she wants to leave; she leaves from the stop, not from the road', () => {
    const world = roadWorld();
    const player = world.spawn('char-a', BESIDE(80));
    setClock(world, 45);
    interact(world, player);
    expect(nodes(world)).toEqual(['east']);
    seconds(world, 54.6);
    expect([worldMsOf(world.sim), changes(world)]).toEqual([99_700, 0]);
    seconds(world, 0.2);
    // One tick earlier: at the moment of departure the pose is already the road.
    expect(stateOf(world)).toMatchObject({ delayMs: 0, heldAtMs: 99_900 });
    seconds(world, 60);
    interact(world, player);
    expect(nodes(world)).toEqual(['east', 'east']);
    expect(poseOf(world)).toMatchObject({ x: 80, stop: 'east' });
    close(world, player);
    expect(stateOf(world)).toMatchObject({ delayMs: 60_200, heldAtMs: null });
    seconds(world, 1);
    expect(poseOf(world)).toMatchObject({ moving: true, stop: null });
  });

  it('leaves from the stop also while the clock hurries to catch up', () => {
    const world = roadWorld();
    const player = world.spawn('char-a', BESIDE(80));
    // 150 ms a tick: from more than a tick before the departure to behind it.
    setClock(world, 98.49);
    interact(world, player);
    world.run(NPC_WALK_COMMANDS.worldClock, null, {
      epochMs: worldMsOf(world.sim) + 100 + 1900,
    });
    seconds(world, 3);
    expect(poseOf(world)).toMatchObject({ x: 80, stop: 'east' });
    expect(stateOf(world).heldAtMs).toBeLessThan(100_000);
  });

  it('the stay is as patient as the road: three minutes from the departure', () => {
    const world = roadWorld();
    const player = world.spawn('char-a', BESIDE(80));
    setClock(world, 45);
    interact(world, player);
    seconds(world, 55 + 179);
    expect(closed(world)).toEqual([]);
    seconds(world, 1);
    expect(closed(world)).toEqual(['walked_on']);
  });

  it('nobody can stop her departure in the minute after a long hold', () => {
    // Held 180 s from 0:38, she reaches `east` 180 s late; with a stay of 10 s she leaves within the minute.
    const { world, player } = meeting(38);
    interact(world, player);
    seconds(world, 184);
    expect(poseOf(world).stop).toBe('east');
    world.sim.world.add(player, Position, { ...BESIDE(80), heading: 0 });
    interact(world, player);
    seconds(world, 10);
    expect(closed(world)).toEqual(['walked_on', 'walked_on']);
    expect(poseOf(world).stop).toBeNull();
  });

  it('late, she stays shorter, but at least ten seconds, and nothing moves when she catches up', () => {
    const { world, player } = meeting(35);
    interact(world, player);
    seconds(world, 55);
    close(world, player);
    expect(stateOf(world).delayMs).toBe(55_100);
    const places = new Set<number>();
    let arrived = 0;
    for (let i = 0; i < 80; i++) {
      world.sim.step();
      const { stop, x } = poseOf(world);
      if (stop === 'east') {
        places.add(x);
        arrived ||= worldMsOf(world.sim);
      }
    }
    // Due at 0:40, there at 1:35.1; she leaves at 1:45.1 instead of 1:40.
    expect(arrived).toBe(95_100);
    expect(stateOf(world).delayMs).toBeGreaterThan(5000);
    expect(stateOf(world).delayMs).toBeLessThan(5300);
    expect([...places]).toEqual([80]);
    while (poseOf(world).stop !== null) world.sim.step();
    expect(worldMsOf(world.sim) - arrived).toBeGreaterThanOrEqual(10_000);
    expect(worldMsOf(world.sim) - arrived).toBeLessThanOrEqual(10_100);
  });

  it('with nobody near she is on time at once, but a player near the place she would jump to counts', () => {
    const lateAt = (watcher: { x: number; z: number }, bot = false) => {
      const { world, player } = meeting(35, { reset_range_m: 30 });
      interact(world, player);
      seconds(world, 90);
      close(world, player);
      world.leave('char-a');
      const other = world.spawn('char-b', watcher);
      if (bot) {
        const row = world.sim.world.require(other, Player);
        world.sim.world.add(other, Player, { ...row, bot: true });
      }
      const from = changes(world);
      while (poseOf(world).stop === null) world.sim.step();
      world.sim.step();
      return { delayMs: stateOf(world).delayMs, x: poseOf(world).x, told: changes(world) - from };
    };
    // Due at 1:40, she arrives at 2:10: on time she would be at `west` already.
    expect(lateAt({ x: 50, z: 190 })).toEqual({ delayMs: 0, x: 20, told: 1 });
    const seen = { x: 80, told: 1 };
    expect(lateAt({ x: 80, z: 100 })).toMatchObject(seen);
    expect(lateAt({ x: 20, z: 100 })).toMatchObject(seen);
    expect(lateAt({ x: 80, z: 100 }, true)).toMatchObject({ delayMs: 0, x: 20 });
  });
});

describe('trade and quests on the road', () => {
  it('sells as long as the shop is open, and the road ends it', () => {
    const { world, player } = meeting(20);
    const state = () => tradeStateOf(world.sim.world, world.sim.content, player, WALKER);
    const buy = () =>
      world.run(SHOP_COMMANDS.buy, player, {
        ...{ npcId: WALKER, itemId: 'item.trade_cap', qty: 1, total: 29 },
      });
    const rich = world.spawn('char-b', BESIDE(41), {
      inventory: { revision: 1, currency: 500, items: [] },
    });
    interact(world, player);
    world.run(NPC_COMMANDS.choose, player, { npcId: WALKER, node: 'road', option: 'shop' });
    interact(world, rich);
    world.run(NPC_COMMANDS.choose, rich, { npcId: WALKER, node: 'road', option: 'shop' });
    seconds(world, 100);
    expect(state()).toBe('ok');
    const trade = { npcId: WALKER, itemId: 'item.trade_cap', qty: 1, total: 29 };
    expect(world.run(SHOP_COMMANDS.buy, rich, trade)).toEqual({ ok: true });
    world.sim.step();
    expect(world.db.snapshotOf('char-b')).toMatchObject({ currency: 471 });
    world.sim.world.add(player, Position, { x: 40, z: 87, heading: 0 });
    expect(state()).toBe('out_of_range');
    world.sim.world.add(player, Position, { ...BESIDE(40), heading: 0 });
    seconds(world, 80);
    expect(closed(world)).toContain('walked_on');
    expect(state()).toBe('no_session');
    expect(buy()).toEqual({ ok: false, reason: 'no_session' });
  });

  it('a trade that waits for the DB when she walks on is still paid once', () => {
    const { world } = meeting(20, { hold_max_s: 2 }, { delayTicks: 30 });
    const rich = world.spawn('char-b', BESIDE(40), {
      inventory: { revision: 1, currency: 500, items: [] },
    });
    interact(world, rich);
    world.run(NPC_COMMANDS.choose, rich, { npcId: WALKER, node: 'road', option: 'shop' });
    world.run(SHOP_COMMANDS.buy, rich, {
      ...{ npcId: WALKER, itemId: 'item.trade_cap', qty: 1, total: 29 },
    });
    seconds(world, 2);
    expect(closed(world)).toEqual(['walked_on']);
    expect(eventsOf(world.log, 'inventory.committed')).toEqual([]);
    seconds(world, 4);
    expect(eventsOf(world.log, 'inventory.committed')).toHaveLength(1);
    expect(world.db.snapshotOf('char-b')).toMatchObject({ currency: 471 });
  });

  it('a hand-in that waits for the DB when she walks on is completed once', () => {
    const world = questWorld({
      delayTicks: 30,
      change: (content) => {
        const walking = withTestWalker(content, WORLD_TEST_ZONE_ID, { hold_max_s: 3 });
        const quests = walking.quests!;
        return {
          ...walking,
          quests: {
            ...quests,
            quests: quests.quests.map((quest) =>
              quest.id === 'quest.test_talk' ? { ...quest, giver: WALKER, turn_in: WALKER } : quest,
            ),
          },
        };
      },
    });
    const player = world.join('char-a', { at: BESIDE(40) });
    setClock(world, 20);
    expect(world.accept(player, 'quest.test_talk', WALKER)).toEqual({ ok: true });
    // The keeper of the quest stands far away: tell the log the talk is over.
    world.place(player, { x: 52, z: 51 });
    world.talk(player, 'npc.test_keeper');
    world.place(player, BESIDE(poseOf(world).x));
    expect(world.turnIn(player, 'quest.test_talk', WALKER)).toEqual({ ok: true });
    seconds(world, 4);
    expect(closed(world).at(-1)).toBe('walked_on');
    seconds(world, 4);
    expect(eventsOf(world.log, 'quests.completed')).toHaveLength(1);
    expect(
      world.run(QUESTS_COMMANDS.turnIn, player, { npcId: WALKER, questId: 'quest.test_talk' }),
    ).toMatchObject({ ok: false });
  });
});

describe('the clock', () => {
  it('without a command the world time is the time of the simulation', () => {
    const world = roadWorld();
    seconds(world, 12);
    expect(worldMsOf(world.sim)).toBe(world.sim.clock.nowMs);
    // The first time counts at once, however near it is.
    setClock(world, 13);
    expect(worldMsOf(world.sim)).toBe(13_000);
    expect(worldMsOf(tradeWorld().sim)).toBe(0);
  });

  it('takes the first time and a large error at once and lets a small one glide', () => {
    const world = roadWorld();
    const epoch = 1_798_000_000_000;
    expect(world.run(NPC_WALK_COMMANDS.worldClock, null, { epochMs: epoch })).toEqual({ ok: true });
    expect(worldMsOf(world.sim)).toBe(epoch);
    const correct = (byMs: number) =>
      world.run(NPC_WALK_COMMANDS.worldClock, null, {
        epochMs: worldMsOf(world.sim) + 100 + byMs,
      });
    const paces = (ticks: number) =>
      Array.from({ length: ticks }, () => {
        const before = worldMsOf(world.sim);
        world.sim.step();
        return worldMsOf(world.sim) - before;
      });
    const before = worldMsOf(world.sim);
    correct(230);
    expect(worldMsOf(world.sim) - before).toBe(100);
    expect(paces(6)).toEqual([150, 150, 150, 150, 130, 100]);
    correct(-120);
    expect(paces(4)).toEqual([50, 50, 80, 100]);
    // A new correction in the middle of a glide starts from where the clock is.
    correct(500);
    expect(paces(2)).toEqual([150, 150]);
    correct(50);
    expect(paces(2)).toEqual([100, 100]);
    const jump = worldMsOf(world.sim);
    correct(600_000);
    expect(worldMsOf(world.sim) - jump).toBe(600_100);
    correct(-2001);
    expect(worldMsOf(world.sim) - jump).toBe(598_199);
  });

  it('is the room’s: no player sets it, nonsense is refused', () => {
    const { world, player } = meeting();
    const set = (actor: EntityId | null, payload: unknown) =>
      world.run(NPC_WALK_COMMANDS.worldClock, actor, payload);
    expect(set(player, { epochMs: 5 })).toEqual({ ok: false, reason: 'forbidden' });
    for (const payload of [{}, { epochMs: -1 }, { epochMs: Number.NaN }, { epochMs: '5' }]) {
      expect(set(null, payload)).toEqual({ ok: false, reason: 'invalid' });
    }
    expect(tradeWorld().run(NPC_WALK_COMMANDS.worldClock, null, { epochMs: 5 }).ok).toBe(true);
  });

  it('a jump moves everybody but the one somebody talks to; she is later by it', () => {
    const { world, player } = meeting(20);
    interact(world, player);
    const at = poseOf(world);
    setClock(world, 60);
    expect(poseOf(world)).toEqual(at);
    expect(stateOf(world)).toEqual({ npcId: WALKER, delayMs: 39_800, heldAtMs: 59_900 });
    seconds(world, 2);
    expect(closed(world)).toEqual([]);
    close(world, player);
    expect(poseOf(world).x).toBe(at.x);
    // On time she would long stand in the east; nobody holds her, so the next jump takes her there.
    world.leave('char-a');
    setClock(world, 30 + stateOf(world).delayMs / 1000);
    expect(poseOf(world).x).toBeCloseTo(60);
  });

  it('a jump during a talk at a stop does not take her away either', () => {
    const world = roadWorld();
    const player = world.spawn('char-a', BESIDE(80));
    setClock(world, 45);
    interact(world, player);
    setClock(world, 115);
    expect([poseOf(world).stop, closed(world)]).toEqual(['east', []]);
    seconds(world, 5);
    expect([poseOf(world).stop, closed(world)]).toEqual(['east', []]);
  });

  it('a jump in the second she still stands, and one that makes her far too late, change nothing for the others', () => {
    const { world, player } = meeting(20, { late_max_s: 30 });
    const other = world.spawn('char-b', BESIDE(41));
    interact(world, player);
    const at = poseOf(world);
    setClock(world, 60);
    expect(interact(world, other)).toEqual({ ok: true });
    close(world, player);
    close(world, other);
    expect(poseOf(world).x).toBe(at.x);
    seconds(world, 1);
    expect(interact(world, other)).toEqual({ ok: false, reason: 'walking_on' });

    const short = meeting(20);
    interact(short.world, short.player);
    close(short.world, short.player);
    const there = poseOf(short.world);
    setClock(short.world, 60);
    expect(poseOf(short.world)).toEqual(there);
    seconds(short.world, 1);
    expect(stateOf(short.world)).toMatchObject({ heldAtMs: null });
    expect(poseOf(short.world).x - there.x).toBeLessThan(0.5);
  });

  it('never makes her early: back in time she moves like the others', () => {
    const { world, player } = meeting(35);
    interact(world, player);
    seconds(world, 10);
    setClock(world, 20);
    // Held for ten seconds at 0:20, so she has not left yet; the talk is out of reach.
    expect(poseOf(world)).toMatchObject({ x: 20, stop: 'west' });
    expect(closed(world)).toEqual(['left']);
    expect(stateOf(world)).toMatchObject({ delayMs: 10_100, heldAtMs: null });
  });

  it('a whole day ahead is no lateness', () => {
    const { world, player } = meeting(20);
    interact(world, player);
    const at = poseOf(world);
    setClock(world, 20.2 + TEST_WALK_PLAN.cycle_ms / 1000);
    expect(poseOf(world)).toEqual(at);
    expect(stateOf(world).delayMs).toBeLessThan(200);
  });
});

describe('a raid', () => {
  /** The spawn of the raid begins 20 m from `west`, the town of the map 40 m from it. */
  const RAID: Invasion = {
    ...TEST_RAID,
    zone: WORLD_TEST_ZONE_ID,
    area: 'town',
    spawn: { center: { x: 20, z: 57 }, radius: 3 },
  };
  const raidWorld = (raid = RAID) =>
    roadWorld(
      { raid_range_m: 20 },
      {
        tweak: (content) => ({
          ...content,
          events: { invasions: [raid], schedule: { invasions: [] } } as never,
        }),
      },
    );
  const phase = (world: TradeWorld, name: SimEvents['events.phase_changed']['phase']) =>
    world.sim.bus.emit('events.phase_changed', {
      ...{ runId: 1, eventId: RAID.id, phase: name, wave: 0, waves: 2 },
    });

  it('keeps her at a stop beside it for as long as it lasts, however long; then she goes on, late', () => {
    const world = raidWorld();
    phase(world, 'announced');
    seconds(world, 5);
    phase(world, 'running');
    seconds(world, 295);
    expect(poseOf(world)).toMatchObject({ stop: 'west', moving: false });
    expect(stateOf(world)).toMatchObject({ delayMs: 0, heldAtMs: 9900 });
    // She can be talked to, longer than on the road, and her patience begins with the end of the raid.
    const player = world.spawn('char-a', { x: 20, z: 82 });
    interact(world, player);
    seconds(world, 200);
    expect(closed(world)).toEqual([]);
    phase(world, 'success');
    seconds(world, 179);
    expect(closed(world)).toEqual([]);
    seconds(world, 2);
    expect(closed(world)).toEqual(['walked_on']);
    seconds(world, 1);
    expect(poseOf(world)).toMatchObject({ stop: null, moving: true });
    expect(stateOf(world).delayMs).toBeGreaterThan(600_000);
  });

  it('nobody jumps past it: neither who is late and unseen nor with the clock', () => {
    const late = raidWorld();
    const player = late.spawn('char-a', BESIDE(76));
    setClock(late, 128);
    late.sim.world.add(player, Position, { x: 24, z: 82, heading: 0 });
    interact(late, player);
    seconds(late, 80);
    close(late, player);
    late.leave('char-a');
    phase(late, 'running');
    seconds(late, 5);
    // On time she would be on the road to `east`.
    expect(poseOf(late)).toMatchObject({ x: 20, stop: 'west' });
    expect(stateOf(late).delayMs).toBeGreaterThan(0);

    const clock = raidWorld();
    phase(clock, 'running');
    setClock(clock, 5);
    setClock(clock, 25);
    expect(poseOf(clock)).toMatchObject({ x: 20, stop: 'west' });
    seconds(clock, 30);
    expect(poseOf(clock).stop).toBe('west');
  });

  it('does not stop who is on the road, stands farther away, or is in another zone; an unknown one is none', () => {
    const road = raidWorld();
    seconds(road, 12);
    phase(road, 'running');
    seconds(road, 20);
    expect([poseOf(road).x, changes(road)]).toEqual([64, 0]);
    // At `east`, 64 m from the spawn, she leaves on time.
    seconds(road, 75);
    expect(poseOf(road).stop).toBeNull();
    for (const raid of [
      { ...RAID, zone: 'zone.elsewhere' as Invasion['zone'] },
      { ...RAID, id: 'event.other' as Invasion['id'] },
      { ...RAID, area: 'nowhere', spawn: { center: { x: 190, z: 190 }, radius: 3 } },
    ]) {
      const world = raidWorld(raid);
      phase(world, 'running');
      seconds(world, 12);
      expect(poseOf(world).stop).toBeNull();
    }
  });

  it('beside the defended town counts like beside the spawn', () => {
    const near = raidWorld({ ...RAID, spawn: { center: { x: 190, z: 190 }, radius: 3 } });
    // The town ends at z = 40, `west` is 40 m from it.
    phase(near, 'running');
    seconds(near, 12);
    expect(poseOf(near).stop).toBeNull();
    const reach = roadWorld(
      { raid_range_m: 40 },
      {
        tweak: (content) => ({
          ...content,
          events: {
            invasions: [{ ...RAID, spawn: { center: { x: 190, z: 190 }, radius: 3 } }],
            schedule: { invasions: [] },
          } as never,
        }),
      },
    );
    phase(reach, 'running');
    seconds(reach, 12);
    expect(poseOf(reach).stop).toBe('west');
  });
});

describe('whatever happens', () => {
  it.each([1, 2, 3])(
    'she stays on her road, never jumps in sight and stands while somebody talks (%i)',
    (seed) => {
      const rng = createRng(seed);
      const world = roadWorld({ hold_max_s: 12, hold_pause_s: 6, late_max_s: 40 });
      const players = Array.from({ length: 4 }, (_, i) =>
        world.spawn(`char-${i}`, { x: 20 + i * 20, z: 84 }),
      );
      setClock(world, 5);
      let before = poseOf(world);
      let heldBefore = false;
      let sent = 0;
      for (let tick = 0; tick < 6000; tick++) {
        const player = players[rng.int(0, players.length - 1)]!;
        const dice = rng.next();
        if (dice < 0.03) {
          world.sim.enqueue({
            type: NPC_COMMANDS.interact,
            actor: player,
            payload: { npcId: WALKER, seq: ++sent },
          });
        } else if (dice < 0.04) {
          world.sim.enqueue({ type: NPC_COMMANDS.close, actor: player, payload: {} });
        } else if (dice < 0.045) {
          world.sim.enqueue({
            type: NPC_WALK_COMMANDS.worldClock,
            actor: null,
            payload: { epochMs: worldMsOf(world.sim) + 100 + rng.float(-1900, 1900) },
          });
        } else if (dice < 0.05) {
          const to = { x: rng.float(10, 90), z: rng.float(70, 95) };
          world.sim.enqueue({
            type: MOVEMENT_COMMANDS.moveTo,
            actor: player,
            payload: { ...to, seq: ++sent },
          });
        }
        world.sim.step();
        const pose = poseOf(world);
        const { delayMs, heldAtMs } = stateOf(world);
        expect(pose.z).toBe(80);
        expect(Math.abs(pose.x - before.x)).toBeLessThanOrEqual(0.3 + 1e-9);
        expect(delayMs).toBeGreaterThanOrEqual(0);
        if (heldAtMs !== null) {
          expect(heldAtMs).toBeLessThanOrEqual(worldMsOf(world.sim));
          if (heldBefore) expect(pose.x).toBeCloseTo(before.x, 9);
        }
        for (const entity of players) {
          if (npcSessionOf(world.sim.world, entity)?.npcId !== WALKER) continue;
          expect(heldAtMs !== null || pose.stop !== null).toBe(true);
        }
        before = pose;
        heldBefore = heldAtMs !== null;
      }
      expect(nodes(world).length).toBeGreaterThan(5);
      expect(closed(world)).toContain('walked_on');
    },
  );

  it.each([4, 5, 6])(
    'every purchase, sale and hand-in on the road is answered and paid exactly once (%i)',
    (seed) => {
      const rng = createRng(seed);
      const TALK = 'quest.test_talk';
      const world = questWorld({
        delayTicks: 12,
        change: (content) => {
          const walking = withTestWalker(content, WORLD_TEST_ZONE_ID, {
            ...{ hold_max_s: 4, hold_pause_s: 3, late_max_s: 60 },
          });
          const quests = walking.quests!;
          return {
            ...walking,
            quests: {
              ...quests,
              quests: quests.quests.map((quest) =>
                quest.id === TALK ? { ...quest, giver: WALKER, turn_in: WALKER } : quest,
              ),
            },
          };
        },
      });
      const ids = ['char-0', 'char-1', 'char-2', 'char-3'];
      const players = ids.map((id) =>
        world.join(id, {
          at: BESIDE(20),
          inventory: { revision: 1, currency: 500, items: [] },
        }),
      );
      setClock(world, 5);
      const trades: Record<string, number> = { asked: 0, taken: 0 };
      for (let tick = 0; tick < 4000; tick++) {
        const at = rng.int(0, players.length - 1);
        const [player, id] = [players[at]!, ids[at]!];
        const session = npcSessionOf(world.sim.world, player);
        const dice = rng.next();
        if (dice < 0.1) world.db.setDelayTicks(rng.int(0, 45));
        if (!session) {
          if (dice > 0.2) continue;
          world.place(player, { x: poseOf(world).x + rng.float(-4, 4), z: 82 });
          interact(world, player, tick);
          continue;
        }
        if (dice < 0.35) {
          const node = session.node;
          world.run(NPC_COMMANDS.choose, player, { npcId: WALKER, node, option: 'shop' });
        } else if (dice < 0.6) {
          trades['asked']!++;
          const bag = world.db.snapshotOf(id)!.items;
          const cap = bag.find(({ itemId }) => itemId === 'item.trade_cap');
          const { ok } = cap
            ? world.run(SHOP_COMMANDS.sell, player, {
                ...{ npcId: WALKER, lines: [{ instanceId: cap.instanceId, qty: 1 }], total: 5 },
              })
            : world.run(SHOP_COMMANDS.buy, player, {
                ...{ npcId: WALKER, itemId: 'item.trade_cap', qty: 1, total: 29 },
              });
          if (ok) trades['taken']!++;
        } else if (dice < 0.7) {
          world.run(QUESTS_COMMANDS.accept, player, { npcId: WALKER, questId: TALK });
        } else if (dice < 0.8) {
          world.run(QUESTS_COMMANDS.turnIn, player, { npcId: WALKER, questId: TALK });
        } else if (dice < 0.85) {
          // The keeper is far away, the talk with the walker ends for it.
          world.place(player, { x: 52, z: 51 });
          world.talk(player, 'npc.test_keeper');
          close(world, player);
        }
      }
      seconds(world, 10);
      const refused = eventsOf(world.log, 'shop.rejected').length;
      expect(refused).toBe(trades['asked']! - trades['taken']!);
      expect(trades['taken']).toBeGreaterThan(20);
      expect(world.db.stats.failed).toEqual({});
      expect(eventsOf(world.log, 'inventory.committed')).toHaveLength(world.db.stats.requested);
      const done = eventsOf(world.log, 'quests.completed').map(({ entity }) => entity);
      expect(new Set(done).size).toBe(done.length);
      expect(done.length).toBeGreaterThan(0);
      let paid = 0;
      for (const [at, id] of ids.entries()) {
        const rows = world.db.ledgerOf(id);
        const held = world.db.snapshotOf(id)!;
        expect(inventorySnapshotOf(world.sim.world, players[at]!)).toEqual(held);
        expect(rows.reduce((sum, row) => sum + row.currencyDelta, 0)).toBe(held.currency);
        const trade = rows.filter(
          ({ reason, op }) => reason.startsWith('shop_') && op === 'currency',
        );
        paid += trade.length;
        const rewards = new Set(
          rows.filter((row) => row.reason === 'quest_reward').map((row) => row.mutationId),
        );
        expect(rewards.size).toBe(done.includes(players[at]!) ? 1 : 0);
      }
      expect(paid).toBe(trades['taken']);
      expect(closed(world)).toContain('walked_on');
    },
  );
});
