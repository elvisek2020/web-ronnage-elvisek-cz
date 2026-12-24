/**
 * Scenario tests for `events` (docs/milestones/M5.1.md §6.5): "given seed 42, the open M5 test zone
 * with the test raid (`TEST_EVENTS`) and players far from the march, when the raid is started,
 * its mobs are hit / healed around / killed and the fake InventoryService commits or refuses, then
 * these phases, waves, contributions and rewards follow". Never the real game content; the manual
 * clock drives every timer.
 */
import { describe, expect, it } from 'vitest';
import {
  createRng,
  createSimulation,
  type Command,
  type CommandResult,
  type EmittedEvent,
  type EntityId,
  type KeyedSeeds,
} from '../../core';
import { contextOf, runTicks } from '../../testing';
import {
  EVENTS_MODULES,
  eventsWorld,
  QUIET,
  RAID_SPAWN,
  TEST_BRUTE,
  TEST_DRILL,
  TEST_EVENTS,
  TEST_RAID,
  TEST_RAIDER,
  type EventsWorldOptions,
} from '../../testing/events-fixture';
import { autoCommitInventory } from '../../testing/inventory';
import {
  eventsOf,
  M5_ZONE_ID,
  m5Content,
  spawnPlayer,
  testInventory,
  type M5World,
} from '../../testing/inventory-fixture';
import { Brain } from '../ai';
import {
  INVENTORY_COMMANDS,
  inventorySnapshotOf,
  requestMutation,
  type CommitPayload,
  type InventoryMutation,
  type ReloadPayload,
} from '../inventory';
import { PRESENCE_COMMANDS } from '../presence';
import { progressOf } from '../progression';
import { Position } from '../spatial';
import { Mob, SPAWN_COMMANDS } from '../spawn';
import { applyDamage, applyHeal, Health, setEndless } from '../vitals';
import {
  contributionOf,
  contributionsOf,
  EVENT_REWARD_SEED_STREAM,
  EVENT_SPAWN_SEED_STREAM,
  EVENTS_COMMANDS,
  EventMob,
  eventRunOf,
  eventSeed,
  eventStreamSeed,
  isEventMob,
  pendingEventRewards,
  REWARD_CONFLICT_WAIT_MS,
  REWARD_MAX_ATTEMPTS,
  REWARD_RETRY_WAIT_MS,
  REWARD_SALT,
  SPAWN_SALT,
  xpBoostOf,
} from './index';

const RAID = TEST_RAID.id;
const DRILL = TEST_DRILL.id;

function run(world: M5World, command: Command): CommandResult {
  world.sim.enqueue(command);
  const outcome = world.sim.step().commands.find((c) => c.command === command);
  if (!outcome) throw new Error('not dispatched');
  return outcome.result;
}

const start = (eventId: string, actor: EntityId | null = null): Command => ({
  type: EVENTS_COMMANDS.start,
  actor,
  payload: { eventId },
});

const stop = (reason: string): Command => ({
  type: EVENTS_COMMANDS.stop,
  actor: null,
  payload: { reason },
});

const boost = (factor: number, source: 'schedule' | 'manual' | null = 'manual'): Command => ({
  type: EVENTS_COMMANDS.setXpBoost,
  actor: null,
  payload: { factor, source },
});

/** Steps until `predicate` holds (max `limit` ticks). */
function until(world: M5World, predicate: () => boolean, limit = 2000): void {
  for (let i = 0; i < limit && !predicate(); i++) world.sim.step();
  expect(predicate()).toBe(true);
}

/** Living event mobs, ascending id. */
function eventMobs(world: M5World): EntityId[] {
  const { world: w } = world.sim;
  return w.query(EventMob).filter((e) => (w.get(e, Health)?.hp ?? 0) > 0);
}

function kill(world: M5World, mob: EntityId, source: EntityId | null): void {
  applyDamage(contextOf(world.sim), mob, 10_000, source);
}

/** Starts the raid and steps until wave 1 is out. */
function running(options: EventsWorldOptions = {}, eventId = RAID): M5World {
  const world = eventsWorld(options);
  expect(run(world, start(eventId))).toEqual({ ok: true });
  until(world, () => eventRunOf(world.sim.world)?.phase === 'running');
  return world;
}

/** Kills every event mob (also queued ones as they appear) with `killers` in turn until success. */
function winRaid(world: M5World, killers: EntityId[]): void {
  let turn = 0;
  until(world, () => {
    const view = eventRunOf(world.sim.world);
    if (view === null || view.phase !== 'running') return true;
    for (const mob of eventMobs(world)) {
      kill(world, mob, killers[turn % killers.length] ?? null);
      turn++;
    }
    return false;
  });
}

describe('events: commands', () => {
  it('validates start (system only, payload, content, one run at a time)', () => {
    const world = eventsWorld();
    const player = spawnPlayer(world, 'char-a', QUIET);
    expect(run(world, start(RAID, player))).toEqual({ ok: false, reason: 'forbidden' });
    expect(run(world, { ...start(RAID), payload: { id: 1 } })).toEqual({
      ok: false,
      reason: 'invalid_payload',
    });
    expect(run(world, start('event.nope'))).toEqual({ ok: false, reason: 'unknown_event' });
    expect(run(world, start(RAID))).toEqual({ ok: true });
    expect(run(world, start(DRILL))).toEqual({ ok: false, reason: 'event_running' });
    expect(run(eventsWorld({ events: null }), start(RAID))).toEqual({
      ok: false,
      reason: 'events_disabled',
    });
  });

  it('stop needs a run and a known reason', () => {
    const world = eventsWorld();
    expect(run(world, stop('gm'))).toEqual({ ok: false, reason: 'no_event' });
    expect(run(world, stop('bored'))).toEqual({ ok: false, reason: 'invalid_payload' });
    expect(run(world, { ...stop('gm'), actor: 1 })).toEqual({ ok: false, reason: 'forbidden' });
  });
});

describe('events: phases and waves', () => {
  it('announces, then spawns wave 1 at the deadline and marches it to the target', () => {
    const world = eventsWorld();
    const t0 = world.sim.clock.nowMs;
    expect(run(world, start(RAID))).toEqual({ ok: true });
    expect(eventRunOf(world.sim.world)).toEqual({
      runId: 1,
      eventId: RAID,
      nameKey: 'event.test_raid.name',
      phase: 'announced',
      wave: 0,
      waves: 2,
      mobsLeft: 0,
      // The command ran in the step that advanced the clock to t0 + 100.
      deadlineMs: t0 + 100 + 2000,
      outcome: null,
    });
    expect(eventsOf(world.log, 'events.phase_changed')).toEqual([
      { runId: 1, eventId: RAID, phase: 'announced', wave: 0, waves: 2, deadlineMs: t0 + 2100 },
    ]);
    // Nothing spawns before the deadline.
    runTicks(world.sim, 19);
    expect(eventRunOf(world.sim.world)?.phase).toBe('announced');
    world.sim.step();
    const view = eventRunOf(world.sim.world);
    expect(view).toMatchObject({ phase: 'running', wave: 1, mobsLeft: 2 });
    expect(view?.deadlineMs).toBe(world.sim.clock.nowMs + 60_000);
    expect(eventsOf(world.log, 'events.wave_started')).toEqual([
      { runId: 1, eventId: RAID, wave: 1, waves: 2, count: 2 },
    ]);
    const spawned = eventsOf(world.log, 'events.mob_spawned');
    expect(spawned.map((s) => [s.runId, s.wave])).toEqual([
      [1, 1],
      [1, 1],
    ]);
    for (const { entity } of spawned) {
      expect(isEventMob(world.sim.world, entity)).toBe(true);
      expect(world.sim.world.require(entity, Mob).slot).toBe(-1);
      const p = world.sim.world.require(entity, Position);
      expect(Math.hypot(p.x - RAID_SPAWN.x, p.z - RAID_SPAWN.z)).toBeLessThanOrEqual(3 + 1e-9);
    }
    // The wave marches west towards the target.
    runTicks(world.sim, 50);
    for (const { entity } of spawned) {
      expect(world.sim.world.require(entity, Position).x).toBeLessThan(RAID_SPAWN.x - 10);
    }
    // phase_changed running comes after the wave's spawns.
    const types = world.log.map((e) => e.type);
    expect(types.indexOf('events.mob_spawned')).toBeLessThan(
      types.lastIndexOf('events.phase_changed'),
    );
  });

  it('starts the first wave in the start command when announce_s is 0', () => {
    const world = eventsWorld();
    expect(run(world, start(DRILL))).toEqual({ ok: true });
    expect(eventRunOf(world.sim.world)).toMatchObject({ phase: 'running', wave: 1, mobsLeft: 1 });
    expect(eventsOf(world.log, 'events.phase_changed').map((p) => p.phase)).toEqual([
      'announced',
      'running',
    ]);
  });

  it('next wave: wave_gap_s after a cleared wave, at most max_alive alive, the rest queued', () => {
    const world = running();
    const a = spawnPlayer(world, 'char-a', QUIET);
    for (const mob of eventMobs(world)) kill(world, mob, a);
    expect(eventRunOf(world.sim.world)).toMatchObject({ wave: 1, mobsLeft: 0 });
    const clearedAt = world.sim.clock.nowMs;
    until(world, () => eventRunOf(world.sim.world)?.wave === 2);
    // wave_gap_s 1: the first step at or after cleared + 1000 ms.
    expect(world.sim.clock.nowMs).toBe(clearedAt + 1000);
    expect(eventsOf(world.log, 'events.wave_started').at(-1)).toMatchObject({ wave: 2, count: 4 });
    // max_alive 3: three spawned, one waits.
    expect(eventRunOf(world.sim.world)?.mobsLeft).toBe(3);
    const [first] = eventMobs(world);
    kill(world, first ?? 0, a);
    expect(eventRunOf(world.sim.world)?.mobsLeft).toBe(2);
    world.sim.step();
    expect(eventRunOf(world.sim.world)?.mobsLeft).toBe(3);
    const wave2 = eventsOf(world.log, 'events.mob_spawned').filter((s) => s.wave === 2);
    expect(wave2).toHaveLength(4);
  });

  it('next wave at the latest wave_interval_s after the previous one, even if it still lives', () => {
    const world = running();
    const spawnedAt = world.sim.clock.nowMs;
    until(world, () => eventRunOf(world.sim.world)?.wave === 2);
    expect(world.sim.clock.nowMs).toBe(spawnedAt + 10_000);
    // Wave 1 still alive (2) + wave 2 up to max_alive 3.
    expect(eventRunOf(world.sim.world)?.mobsLeft).toBe(3);
  });

  it('succeeds when every wave is defeated, shows the result for result_s, then ends', () => {
    const world = running();
    const a = spawnPlayer(world, 'char-a', QUIET);
    winRaid(world, [a]);
    const view = eventRunOf(world.sim.world);
    expect(view).toMatchObject({ phase: 'success', outcome: 'success', mobsLeft: 0, wave: 2 });
    expect(view?.deadlineMs).toBe(world.sim.clock.nowMs + 3000);
    expect(eventsOf(world.log, 'events.ended')).toEqual([
      {
        runId: 1,
        eventId: RAID,
        outcome: 'success',
        waves: 2,
        wavesCleared: 2,
        contributors: 1,
        eligible: 1,
      },
    ]);
    runTicks(world.sim, 30);
    expect(eventRunOf(world.sim.world)).toBeNull();
    expect(eventsOf(world.log, 'events.phase_changed').map((p) => p.phase)).toEqual([
      'announced',
      'running',
      'success',
      'ended',
    ]);
    expect(eventsOf(world.log, 'events.phase_changed').at(-1)).toEqual({
      runId: 1,
      eventId: RAID,
      phase: 'ended',
      wave: 2,
      waves: 2,
      outcome: 'success',
    });
    // A new run may start now.
    expect(run(world, start(DRILL))).toEqual({ ok: true });
    expect(eventRunOf(world.sim.world)?.runId).toBe(2);
  });

  it('fails at the time limit: the remaining mobs vanish, nobody is rewarded', () => {
    const world = running();
    const a = spawnPlayer(world, 'char-a', QUIET);
    const [first] = eventMobs(world);
    kill(world, first ?? 0, a);
    until(world, () => eventRunOf(world.sim.world)?.phase === 'failure', 700);
    expect(
      world.sim.world.query(EventMob).filter((e) => (world.sim.world.get(e, Health)?.hp ?? 0) > 0),
    ).toEqual([]);
    const ended = eventsOf(world.log, 'events.ended');
    expect(ended).toEqual([
      {
        runId: 1,
        eventId: RAID,
        outcome: 'failure',
        waves: 2,
        wavesCleared: 0,
        contributors: 1,
        eligible: 0,
      },
    ]);
    const gone = eventsOf(world.log, 'events.mob_gone');
    expect(gone.filter((g) => g.reason === 'removed').length).toBeGreaterThan(0);
    expect(eventsOf(world.log, 'events.rewards_planned')).toEqual([]);
    runTicks(world.sim, 40);
    expect(eventRunOf(world.sim.world)).toBeNull();
    expect(eventsOf(world.log, 'events.reward_delivered')).toEqual([]);
  });

  it('stop: gm/cli = stopped, maintenance/shutdown = aborted, mobs removed, no rewards', () => {
    for (const [reason, outcome] of [
      ['gm', 'stopped'],
      ['cli', 'stopped'],
      ['maintenance', 'aborted'],
      ['shutdown', 'aborted'],
    ] as const) {
      const world = running();
      const a = spawnPlayer(world, 'char-a', QUIET);
      const [first] = eventMobs(world);
      applyDamage(contextOf(world.sim), first ?? 0, 5, a);
      expect(run(world, stop(reason))).toEqual({ ok: true });
      expect(eventRunOf(world.sim.world)).toBeNull();
      expect(world.sim.world.query(EventMob)).toEqual([]);
      expect(eventsOf(world.log, 'events.ended')).toMatchObject([
        { outcome, wavesCleared: 0, contributors: 1, eligible: 0 },
      ]);
      expect(eventsOf(world.log, 'events.phase_changed').at(-1)).toMatchObject({
        phase: 'ended',
        outcome,
      });
      expect(eventsOf(world.log, 'events.rewards_planned')).toEqual([]);
    }
  });

  it('stop during the announcement removes nothing and ends the run', () => {
    const world = eventsWorld();
    run(world, start(RAID));
    expect(run(world, stop('gm'))).toEqual({ ok: true });
    expect(eventsOf(world.log, 'events.ended')).toMatchObject([{ outcome: 'stopped' }]);
    runTicks(world.sim, 30);
    expect(eventsOf(world.log, 'events.mob_spawned')).toEqual([]);
  });

  it('stop during the success display only ends it; planned rewards are still delivered', () => {
    const world = running({ commit: { delayTicks: 3 } });
    const a = spawnPlayer(world, 'char-a', QUIET);
    winRaid(world, [a]);
    expect(eventRunOf(world.sim.world)?.phase).toBe('success');
    expect(run(world, stop('gm'))).toEqual({ ok: true });
    expect(eventRunOf(world.sim.world)).toBeNull();
    // `events.ended` was emitted once, at success.
    expect(eventsOf(world.log, 'events.ended').map((e) => e.outcome)).toEqual(['success']);
    runTicks(world.sim, 10);
    expect(eventsOf(world.log, 'events.reward_delivered').map((r) => r.characterId)).toEqual([
      'char-a',
    ]);
  });
});

describe('events: determinism', () => {
  const spawnPoints = (seed: number) => {
    const world = running({ seed });
    return eventsOf(world.log, 'events.mob_spawned').map(({ entity }) => {
      const p = world.sim.world.require(entity, Position);
      return [p.x, p.z];
    });
  };

  it('the same seed gives the same spawn points; another seed other ones', () => {
    expect(spawnPoints(42)).toEqual(spawnPoints(42));
    expect(spawnPoints(42)).not.toEqual(spawnPoints(7));
  });

  it('the same seed gives the same item rolls', () => {
    const rolls = (seed: number) => {
      const world = running({ seed });
      const players = ['char-a', 'char-b', 'char-c', 'char-d'].map((id, i) =>
        spawnPlayer(world, id, { x: QUIET.x + i * 3, z: QUIET.z }),
      );
      winRaid(world, players);
      return eventsOf(world.log, 'events.rewards_planned')[0]?.rewards.map((r) => r.items);
    };
    const first = rolls(42);
    expect(first).toHaveLength(4);
    expect(rolls(42)).toEqual(first);
  });
});

/**
 * A fixed fake host key (`SimContext.keyedSeeds`): a pure FNV-1a style mix of the key, the stream
 * and both numbers, recording every call. Stands in for the server's HMAC (rooms/keyed-seeds.ts).
 */
function fakeKeyedSeeds(key: number, calls: Array<[string, number, number]> = []): KeyedSeeds {
  return {
    seed(stream, a, b) {
      calls.push([stream, a, b]);
      let h = (0x811c9dc5 ^ key) >>> 0;
      for (const ch of `${stream}:${a}:${b}`) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193);
      return h >>> 0;
    },
  };
}

/** `eventsWorld` with the host's keyed seeds injected (the testing helper has no such option). */
function keyedEventsWorld(keyedSeeds: KeyedSeeds, seed = 42): M5World {
  const content = {
    ...m5Content({ mobs: [TEST_RAIDER, TEST_BRUTE] }),
    events: TEST_EVENTS,
  };
  const sim = createSimulation({ modules: EVENTS_MODULES, seed, tickMs: 100, content, keyedSeeds });
  const db = autoCommitInventory(sim);
  const log: EmittedEvent[] = [];
  sim.bus.onAny((event) => log.push(event));
  return { sim, db, log };
}

/** The fixed fake host key of the keyed seed tests. */
const KEY = 0x2b2b;

describe('events: keyed seeds (security review M5.1)', () => {
  it('eventStreamSeed uses the host keyed seeds when injected, else eventSeed of the sim seed', () => {
    const ctx = contextOf(eventsWorld().sim);
    expect(eventStreamSeed(ctx, EVENT_REWARD_SEED_STREAM, 3, REWARD_SALT)).toBe(
      eventSeed(ctx.rng.seed, 3, REWARD_SALT),
    );
    const calls: Array<[string, number, number]> = [];
    const keyed = {
      ...ctx,
      keyedSeeds: {
        seed(stream: string, a: number, b: number) {
          calls.push([stream, a, b]);
          return -2; // a host returning a signed value still yields a uint32
        },
      },
    };
    expect(eventStreamSeed(keyed, EVENT_SPAWN_SEED_STREAM, 3, SPAWN_SALT)).toBe(0xffff_fffe);
    expect(eventStreamSeed(keyed, EVENT_REWARD_SEED_STREAM, 3, REWARD_SALT)).toBe(0xffff_fffe);
    expect(calls).toEqual([
      [EVENT_SPAWN_SEED_STREAM, 3, SPAWN_SALT],
      [EVENT_REWARD_SEED_STREAM, 3, REWARD_SALT],
    ]);
  });

  /** Spawn points and item rolls of one won raid (4 contributors) in `world`. */
  function outcome(world: M5World) {
    expect(run(world, start(RAID))).toEqual({ ok: true });
    until(world, () => eventRunOf(world.sim.world)?.phase === 'running');
    const spawns = eventsOf(world.log, 'events.mob_spawned').map(({ entity }) => {
      const p = world.sim.world.require(entity, Position);
      return [p.x, p.z];
    });
    const players = ['char-a', 'char-b', 'char-c', 'char-d'].map((id, i) =>
      spawnPlayer(world, id, { x: QUIET.x + i * 3, z: QUIET.z }),
    );
    winRaid(world, players);
    const rolls = eventsOf(world.log, 'events.rewards_planned')[0]?.rewards.map((r) => r.items);
    return { spawns, rolls };
  }

  /** The item rolls of 4 eligible characters from a reward stream seeded with `seed` (§6.1.5). */
  function expectedRolls(seed: number): Array<Array<{ itemId: string; qty: number }>> {
    const rng = createRng(seed);
    const { item_chance: chance, items } = TEST_RAID.reward;
    return [0, 1, 2, 3].map(() => {
      if (!rng.chance(chance)) return [];
      const picked = items[rng.weightedIndex(items.map((item) => item.weight))];
      return picked ? [{ itemId: picked.item, qty: picked.qty }] : [];
    });
  }

  it('seeds the wave spawn points and the reward rolls from the keyed streams of the run', () => {
    const calls: Array<[string, number, number]> = [];
    const keyed = outcome(keyedEventsWorld(fakeKeyedSeeds(KEY, calls)));
    const unkeyed = outcome(eventsWorld({ seed: 42 }));
    expect(calls).toEqual([
      [EVENT_SPAWN_SEED_STREAM, 1, SPAWN_SALT],
      [EVENT_REWARD_SEED_STREAM, 1, REWARD_SALT],
    ]);
    // Same sim seed (42), but the keyed path: neither the spawn points nor the rolls follow the
    // public sim seed any more.
    expect(keyed.rolls).toHaveLength(4);
    expect(keyed.rolls).toEqual(
      expectedRolls(fakeKeyedSeeds(KEY).seed(EVENT_REWARD_SEED_STREAM, 1, REWARD_SALT)),
    );
    expect(unkeyed.rolls).toEqual(expectedRolls(eventSeed(42, 1, REWARD_SALT)));
    expect(keyed.spawns).not.toEqual(unkeyed.spawns);
    expect(keyed.rolls).not.toEqual(unkeyed.rolls);
    // Deterministic for one key, different for another.
    expect(outcome(keyedEventsWorld(fakeKeyedSeeds(KEY)))).toEqual(keyed);
    expect(outcome(keyedEventsWorld(fakeKeyedSeeds(0xbeef))).spawns).not.toEqual(keyed.spawns);
  });
});

describe('events: contribution', () => {
  it('counts effective damage of players to event mobs (no overkill, no other sources)', () => {
    const world = running();
    const a = spawnPlayer(world, 'char-a', QUIET);
    const b = spawnPlayer(world, 'char-b', { x: QUIET.x + 3, z: QUIET.z });
    const [m1, m2] = eventMobs(world);
    const ctx = contextOf(world.sim);
    applyDamage(ctx, m1 ?? 0, 10, a);
    applyDamage(ctx, m1 ?? 0, 100, b); // 20 HP left: 20 count, not 100
    applyDamage(ctx, m2 ?? 0, 7, null); // environment: nobody
    expect(contributionsOf(world.sim.world)).toEqual([
      { characterId: 'char-a', points: 10, share: 10 / 30, eligible: true },
      { characterId: 'char-b', points: 20, share: 20 / 30, eligible: true },
    ]);
    expect(contributionOf(world.sim.world, 'char-a')?.points).toBe(10);
    expect(contributionOf(world.sim.world, 'char-z')).toBeNull();
  });

  it('M4.19: bots of the server never contribute, so they take nothing from the players', () => {
    const world = running();
    const player = spawnPlayer(world, 'char-a', QUIET);
    const bot = spawnPlayer(world, 'char-bot', { x: QUIET.x + 3, z: QUIET.z, bot: true });
    const [m1, m2] = eventMobs(world);
    const ctx = contextOf(world.sim);
    applyDamage(ctx, m1 ?? 0, 15, bot);
    applyDamage(ctx, m1 ?? 0, 5, player);
    // HP a bot lost to the raid is no healing to earn points with, and it earns none by healing.
    applyDamage(ctx, bot, 20, m2 ?? 0);
    applyHeal(ctx, bot, 20, player);
    applyDamage(ctx, player, 10, m2 ?? 0);
    applyHeal(ctx, player, 10, bot);
    expect(contributionsOf(world.sim.world)).toEqual([
      { characterId: 'char-a', points: 5, share: 1, eligible: true },
    ]);
  });

  it('counts heal_weight × healing only up to the HP lost to event mobs (self-heals included)', () => {
    const world = running();
    const fighter = spawnPlayer(world, 'char-a', QUIET);
    const healer = spawnPlayer(world, 'char-h', { x: QUIET.x + 3, z: QUIET.z });
    const idle = spawnPlayer(world, 'char-i', { x: QUIET.x + 6, z: QUIET.z });
    const ctx = contextOf(world.sim);
    const [mob] = eventMobs(world);
    // HP lost elsewhere (environment) is no healable credit, even for somebody fighting the raid.
    for (const p of [fighter, healer, idle]) applyDamage(ctx, p, 40, null);
    applyHeal(ctx, idle, 20, healer);
    expect(contributionOf(world.sim.world, 'char-h')).toBeNull();
    applyDamage(ctx, mob ?? 0, 4, fighter); // 4 damage points
    applyHeal(ctx, fighter, 20, healer); // fighter lost nothing to event mobs: 0
    expect(contributionOf(world.sim.world, 'char-h')).toBeNull();
    // The event mob hits the fighter for 12: 12 HP of healable credit.
    applyDamage(ctx, fighter, 12, mob ?? 0);
    applyHeal(ctx, fighter, 10, healer); // 10 × 0.5 = 5
    applyHeal(ctx, fighter, 6, fighter); // only 2 HP left to credit: self-heal 2 × 0.5 = 1
    applyHeal(ctx, fighter, 6, healer); // nothing left: 0
    expect(contributionOf(world.sim.world, 'char-h')?.points).toBe(5);
    expect(contributionOf(world.sim.world, 'char-a')?.points).toBe(4 + 1);
    // A player hit by an event mob counts too, even without hitting back.
    applyDamage(ctx, idle, 8, mob ?? 0);
    applyHeal(ctx, idle, 8, healer); // 8 × 0.5 = 4
    expect(contributionOf(world.sim.world, 'char-h')?.points).toBe(9);
  });

  it('a death clears the healable credit (respawn refills, heals after it earn nothing)', () => {
    const world = running();
    const fighter = spawnPlayer(world, 'char-a', QUIET);
    const healer = spawnPlayer(world, 'char-h', { x: QUIET.x + 3, z: QUIET.z });
    const ctx = contextOf(world.sim);
    const [mob] = eventMobs(world);
    applyDamage(ctx, fighter, 30, mob ?? 0);
    applyDamage(ctx, fighter, 100_000, null); // dies to something else
    expect(eventRunOf(world.sim.world)?.phase).toBe('running');
    applyHeal(ctx, fighter, 30, healer); // dead: applyHeal does nothing anyway
    expect(contributionOf(world.sim.world, 'char-h')).toBeNull();
  });

  it('endless health (super mode) builds up no healable credit', () => {
    const world = running();
    const staff = spawnPlayer(world, 'char-gm', QUIET);
    const healer = spawnPlayer(world, 'char-h', { x: QUIET.x + 3, z: QUIET.z });
    const ctx = contextOf(world.sim);
    const [mob] = eventMobs(world);
    setEndless(ctx, staff, true);
    for (let i = 0; i < 50; i++) applyDamage(ctx, staff, 100, mob ?? 0);
    setEndless(ctx, staff, false);
    applyDamage(ctx, staff, 20, null); // HP lost to something else
    applyHeal(ctx, staff, 20, healer);
    expect(contributionOf(world.sim.world, 'char-h')).toBeNull();
  });

  it('counts nothing before the waves come or after the end', () => {
    const world = eventsWorld();
    const a = spawnPlayer(world, 'char-a', QUIET);
    run(world, start(RAID));
    applyHeal(contextOf(world.sim), a, 10, a);
    expect(contributionsOf(world.sim.world)).toEqual([]);
  });
});

describe('events: rewards', () => {
  it('rewards every contributor at or above max(1, total × min_share), nobody else', () => {
    const world = running();
    const a = spawnPlayer(world, 'char-a', QUIET);
    const b = spawnPlayer(world, 'char-b', { x: QUIET.x + 3, z: QUIET.z });
    const low = spawnPlayer(world, 'char-low', { x: QUIET.x + 6, z: QUIET.z });
    spawnPlayer(world, 'char-idle', { x: QUIET.x + 9, z: QUIET.z });
    const [first] = eventMobs(world);
    applyDamage(contextOf(world.sim), first ?? 0, 1, low); // 1 point of 240: below 10 %
    winRaid(world, [a, b]);
    const contributions = contributionsOf(world.sim.world);
    expect(contributions.map((c) => [c.characterId, c.eligible])).toEqual([
      ['char-a', true],
      ['char-b', true],
      ['char-low', false],
    ]);
    const planned = eventsOf(world.log, 'events.rewards_planned')[0]?.rewards ?? [];
    expect(planned.map((p) => [p.characterId, p.xp, p.sp, p.currency])).toEqual([
      ['char-a', 100, 10, 50],
      ['char-b', 100, 10, 50],
    ]);
    expect(eventsOf(world.log, 'events.ended')[0]).toMatchObject({ contributors: 3, eligible: 2 });
    runTicks(world.sim, 5);
    const delivered = eventsOf(world.log, 'events.reward_delivered');
    expect(delivered.map((d) => d.characterId)).toEqual(['char-a', 'char-b']);
    for (const d of delivered) {
      expect(d).toMatchObject({ xp: 100, sp: 10, currency: 50, inventoryFailed: false });
      // Ledger: one event_reward currency row of +50 per rewarded character.
      const rows = world.db.ledgerOf(d.characterId).filter((r) => r.reason === 'event_reward');
      expect(rows.filter((r) => r.op === 'currency').map((r) => r.currencyDelta)).toEqual([50]);
      expect(rows.every((r) => r.sourceRef === `event:${RAID}#1`)).toBe(true);
    }
    expect(world.db.lootKeys()).toEqual(['event:1:char-a', 'event:1:char-b']);
    expect(world.db.ledgerOf('char-idle').filter((r) => r.reason === 'event_reward')).toEqual([]);
    expect(pendingEventRewards(world.sim.world)).toEqual([]);
  });

  it('delivers XP/SP with grantXp and the money and item through one inventory mutation', () => {
    const world = running({}, DRILL);
    const a = spawnPlayer(world, 'char-a', QUIET);
    const before = progressOf(world.sim.world, world.sim.content, a);
    const requested = world.log.length;
    winRaid(world, [a]);
    runTicks(world.sim, 3);
    const mutations = eventsOf(world.log.slice(requested), 'inventory.mutation_requested');
    expect(mutations.map((m) => m.mutation.reason)).toEqual(['event_reward']);
    expect(mutations[0]?.mutation).toMatchObject({
      characterId: 'char-a',
      eventReward: { runId: 1, eventId: DRILL },
      sourceRef: `event:${DRILL}#1`,
      gained: [
        { itemId: 'currency.test_coin', qty: 50 },
        { itemId: 'item.test_cap', qty: 1 },
      ],
    });
    expect(eventsOf(world.log, 'events.reward_delivered')).toEqual([
      {
        runId: 1,
        eventId: DRILL,
        characterId: 'char-a',
        entity: a,
        xp: 100,
        sp: 10,
        currency: 50,
        items: [{ itemId: 'item.test_cap', qty: 1 }],
        itemsForfeited: false,
        inventoryFailed: false,
        xpForfeited: false,
      },
    ]);
    const snapshot = inventorySnapshotOf(world.sim.world, a);
    expect(snapshot?.currency).toBe(50);
    expect(snapshot?.items.map((i) => i.itemId)).toEqual(['item.test_cap']);
    const after = progressOf(world.sim.world, world.sim.content, a);
    // Kill XP of the raider (20) + the reward (100), SP 2 + 10.
    expect((after?.sp ?? 0) - (before?.sp ?? 0)).toBe(12);
    const xpEvents = eventsOf(world.log, 'progression.xp_gained').map((e) => [e.xp, e.source]);
    expect(xpEvents).toEqual([
      [20, expect.any(Number)],
      [100, null],
    ]);
  });

  it('waits while the character has a pending mutation (busy), then delivers', () => {
    const world = running({ commit: { delayTicks: 4 } }, DRILL);
    const a = spawnPlayer(world, 'char-a', QUIET);
    // Occupy the inventory with a GM-like grant right before the win.
    const ctx = contextOf(world.sim);
    expect(
      requestMutation(ctx, a, {
        reason: 'gm_grant',
        ops: [{ op: 'currency', delta: 1 }],
      }).ok,
    ).toBe(true);
    winRaid(world, [a]);
    world.sim.step();
    expect(eventsOf(world.log, 'events.reward_delivered')).toEqual([]);
    expect(pendingEventRewards(world.sim.world).map((p) => p.characterId)).toEqual(['char-a']);
    runTicks(world.sim, 15);
    expect(eventsOf(world.log, 'events.reward_delivered')).toHaveLength(1);
    expect(inventorySnapshotOf(world.sim.world, a)?.currency).toBe(51);
  });

  it('a full bag forfeits the item, the money and XP still come', () => {
    const world = running({ bagSlots: 1 }, DRILL);
    const a = spawnPlayer(world, 'char-a', {
      ...QUIET,
      inventory: testInventory([['bag:0', 'item.test_sword']]),
    });
    winRaid(world, [a]);
    runTicks(world.sim, 3);
    expect(eventsOf(world.log, 'events.reward_delivered')).toMatchObject([
      { currency: 50, items: [], itemsForfeited: true, inventoryFailed: false },
    ]);
    expect(inventorySnapshotOf(world.sim.world, a)?.currency).toBe(50);
  });

  it('already_claimed counts as delivered (exactly once, nothing written twice)', () => {
    const world = running({}, DRILL);
    const a = spawnPlayer(world, 'char-a', QUIET);
    world.db.failNext('already_claimed');
    winRaid(world, [a]);
    runTicks(world.sim, 5);
    expect(eventsOf(world.log, 'events.reward_delivered')).toMatchObject([
      { characterId: 'char-a', currency: 50, inventoryFailed: false },
    ]);
    expect(
      eventsOf(world.log, 'inventory.mutation_requested').filter(
        (m) => m.mutation.reason === 'event_reward',
      ),
    ).toHaveLength(1);
  });

  it('holds the reward of a character away at success and delivers it on the rejoin', () => {
    const world = running();
    const a = spawnPlayer(world, 'char-a', QUIET);
    const leaver = spawnPlayer(world, 'char-l', { x: QUIET.x + 3, z: QUIET.z });
    const [first] = eventMobs(world);
    kill(world, first ?? 0, leaver);
    expect(run(world, despawn('char-l'))).toEqual({ ok: true });
    winRaid(world, [a]);
    runTicks(world.sim, 5);
    expect(eventsOf(world.log, 'events.reward_delivered').map((d) => d.characterId)).toEqual([
      'char-a',
    ]);
    expect(pendingEventRewards(world.sim.world).map((p) => p.characterId)).toEqual(['char-l']);
    runTicks(world.sim, 50);
    const back = spawnPlayer(world, 'char-l', {
      ...QUIET,
      ...(world.db.snapshotOf('char-l') ? { inventory: world.db.snapshotOf('char-l') } : {}),
    });
    runTicks(world.sim, 5);
    const delivered = eventsOf(world.log, 'events.reward_delivered');
    expect(delivered.map((d) => [d.characterId, d.entity])).toEqual([
      ['char-a', a],
      ['char-l', back],
    ]);
    expect(pendingEventRewards(world.sim.world)).toEqual([]);
    // Never twice: leaving and coming back again changes nothing.
    run(world, despawn('char-l'));
    spawnPlayer(world, 'char-l', { ...QUIET, inventory: world.db.snapshotOf('char-l') });
    runTicks(world.sim, 10);
    expect(eventsOf(world.log, 'events.reward_delivered')).toHaveLength(2);
    expect(eventsOf(world.log, 'events.reward_forfeited')).toEqual([]);
  });

  it('forfeits a held reward when hold_s passes before the rejoin', () => {
    const world = running();
    const a = spawnPlayer(world, 'char-a', QUIET);
    const leaver = spawnPlayer(world, 'char-l', { x: QUIET.x + 3, z: QUIET.z });
    const [first] = eventMobs(world);
    kill(world, first ?? 0, leaver);
    run(world, despawn('char-l'));
    winRaid(world, [a]);
    const successAt = world.sim.clock.nowMs;
    until(world, () => eventsOf(world.log, 'events.reward_forfeited').length > 0, 400);
    expect(world.sim.clock.nowMs).toBe(successAt + 30_000);
    expect(eventsOf(world.log, 'events.reward_forfeited')).toEqual([
      { runId: 1, eventId: RAID, characterId: 'char-l' },
    ]);
    spawnPlayer(world, 'char-l', QUIET);
    runTicks(world.sim, 5);
    expect(eventsOf(world.log, 'events.reward_delivered').map((d) => d.characterId)).toEqual([
      'char-a',
    ]);
  });

  it('a character that leaves while its reward is queued gets it on the rejoin', () => {
    const world = running({ commit: { delayTicks: 6 } }, DRILL);
    const a = spawnPlayer(world, 'char-a', QUIET);
    // Busy at success, so the reward waits in the queue.
    requestMutation(contextOf(world.sim), a, {
      reason: 'gm_grant',
      ops: [{ op: 'currency', delta: 1 }],
    });
    winRaid(world, [a]);
    run(world, despawn('char-a'));
    runTicks(world.sim, 10);
    expect(eventsOf(world.log, 'events.reward_delivered')).toEqual([]);
    expect(pendingEventRewards(world.sim.world).map((p) => p.characterId)).toEqual(['char-a']);
    spawnPlayer(world, 'char-a', { ...QUIET, inventory: world.db.snapshotOf('char-a') });
    runTicks(world.sim, 12);
    expect(eventsOf(world.log, 'events.reward_delivered').map((d) => d.characterId)).toEqual([
      'char-a',
    ]);
  });
});

/** Event reward mutations requested so far, with the `clock.nowMs` of the requesting step. */
function rewardRequests(world: M5World): Array<{ mutation: InventoryMutation; atMs: number }> {
  const requests: Array<{ mutation: InventoryMutation; atMs: number }> = [];
  world.sim.bus.on('inventory.mutation_requested', ({ mutation }) => {
    if (mutation.reason === 'event_reward')
      requests.push({ mutation, atMs: world.sim.clock.nowMs });
  });
  return requests;
}

/** Failures of event reward mutations, with the `clock.nowMs` of the reporting step. */
function rewardFailures(world: M5World): Array<{ reason: string; atMs: number }> {
  const failures: Array<{ reason: string; atMs: number }> = [];
  world.sim.bus.on('inventory.mutation_failed', ({ mutation, reason }) => {
    if (mutation.reason === 'event_reward') failures.push({ reason, atMs: world.sim.clock.nowMs });
  });
  return failures;
}

/**
 * The fake DB commits the next mutation matching `lost`, but its answer is lost on the way back:
 * the sim gets `db_error` (the server's view of a dropped connection after COMMIT). The fake
 * enqueues its answer inside its own `inventory.mutation_requested` listener, before ours runs,
 * so every answer is enqueued as a mutable copy that our listener may still rewrite.
 */
function loseNextAnswer(world: M5World, lost: (mutation: InventoryMutation) => boolean): void {
  const answers = new Map<number, { payload: CommitPayload }>();
  let done = false;
  const enqueue = world.sim.enqueue.bind(world.sim);
  world.sim.enqueue = (command: Command) => {
    if (command.type !== INVENTORY_COMMANDS.commit) {
      enqueue(command);
      return;
    }
    const answer = { ...command, payload: command.payload as CommitPayload };
    answers.set(answer.payload.mutationId, answer);
    enqueue(answer);
  };
  world.sim.bus.on('inventory.mutation_requested', ({ mutation }) => {
    const answer = answers.get(mutation.mutationId);
    if (done || !answer || !lost(mutation)) return;
    done = true;
    answer.payload = { mutationId: mutation.mutationId, ok: false, reason: 'db_error' };
  });
}

/** DB round trip of the emulated server reload (ticks between the request and the command). */
const RELOAD_LATENCY_TICKS = 2;

/**
 * Emulates the server's reload (rooms/zone-inventory.ts): a `conflict` of the character's mutation
 * loads the DB snapshot and enqueues `inventory.reload` RELOAD_LATENCY_TICKS later; refused as
 * `busy` (a mutation pending), it reloads again once the next mutation settled. A `db_error`
 * reloads nothing. Returns the reload outcomes.
 */
function emulateServerReload(
  world: M5World,
  characterId: string,
  entity: EntityId,
  latencyTicks = RELOAD_LATENCY_TICKS,
): CommandResult[] {
  const results: CommandResult[] = [];
  let dueTick: number | null = null;
  let afterMutation = false;
  const want = () => {
    afterMutation = false;
    dueTick ??= world.sim.clock.tick + latencyTicks;
  };
  world.sim.bus.on('inventory.mutation_failed', ({ mutation, reason }) => {
    if (mutation.characterId === characterId && (reason === 'conflict' || afterMutation)) want();
  });
  world.sim.bus.on('inventory.committed', ({ mutation }) => {
    if (mutation.characterId === characterId && afterMutation) want();
  });
  const step = world.sim.step.bind(world.sim);
  world.sim.step = () => {
    let reload: Command<ReloadPayload> | null = null;
    const snapshot = world.db.snapshotOf(characterId);
    if (dueTick !== null && world.sim.clock.tick + 1 >= dueTick && snapshot) {
      dueTick = null;
      reload = { type: INVENTORY_COMMANDS.reload, actor: null, payload: { entity, snapshot } };
      world.sim.enqueue(reload);
    }
    const report = step();
    const result = reload ? report.commands.find((c) => c.command === reload)?.result : undefined;
    if (result) {
      results.push(result);
      if (!result.ok && result.reason === 'busy') afterMutation = true;
    }
    return report;
  };
  return results;
}

describe('events: reward retries (M5.1 §6.1.6 step 7)', () => {
  it('a conflict waits for the server reload, then the retry against the fresh view succeeds', () => {
    const world = running({}, DRILL);
    const a = spawnPlayer(world, 'char-a', QUIET);
    const reloads = emulateServerReload(world, 'char-a', a);
    const requests = rewardRequests(world);
    const failures = rewardFailures(world);
    // The DB moves on behind the sim's back (a GM grant whose answer was lost): the sim view is
    // stale, so the reward transaction conflicts.
    loseNextAnswer(world, (m) => m.reason === 'gm_grant');
    requestMutation(contextOf(world.sim), a, {
      reason: 'gm_grant',
      ops: [{ op: 'currency', delta: 1 }],
    });
    runTicks(world.sim, 2);
    expect(world.db.snapshotOf('char-a')?.currency).toBe(1);
    expect(inventorySnapshotOf(world.sim.world, a)?.currency).toBe(0);
    winRaid(world, [a]);
    until(world, () => eventsOf(world.log, 'events.reward_delivered').length > 0, 50);
    expect(failures.map((f) => f.reason)).toEqual(['conflict']);
    expect(requests).toHaveLength(2);
    const [failure] = failures;
    const retry = requests[1];
    // Not in the failing step, but as soon as the reload landed (well before the fallback wait).
    expect(retry?.atMs).toBeGreaterThan(failure?.atMs ?? Infinity);
    expect((retry?.atMs ?? 0) - (failure?.atMs ?? 0)).toBeLessThan(REWARD_RETRY_WAIT_MS);
    expect(retry?.mutation.expectedRevision).not.toBe(requests[0]?.mutation.expectedRevision);
    expect(reloads).toEqual([{ ok: true }]);
    expect(eventsOf(world.log, 'events.reward_delivered')).toMatchObject([
      { characterId: 'char-a', currency: 50, items: [{ itemId: 'item.test_cap', qty: 1 }] },
    ]);
    expect(eventsOf(world.log, 'events.reward_delivered')[0]?.inventoryFailed).toBe(false);
    expect(world.db.snapshotOf('char-a')?.currency).toBe(51);
    expect(inventorySnapshotOf(world.sim.world, a)?.currency).toBe(51);
  });

  it('a conflict waits for a slow reload (longer than REWARD_RETRY_WAIT_MS), never retrying early', () => {
    const world = running({}, DRILL);
    const a = spawnPlayer(world, 'char-a', QUIET);
    const slowTicks = Math.ceil((REWARD_RETRY_WAIT_MS * 3) / 100);
    emulateServerReload(world, 'char-a', a, slowTicks);
    const requests = rewardRequests(world);
    const failures = rewardFailures(world);
    loseNextAnswer(world, (m) => m.reason === 'gm_grant');
    requestMutation(contextOf(world.sim), a, {
      reason: 'gm_grant',
      ops: [{ op: 'currency', delta: 1 }],
    });
    runTicks(world.sim, 2);
    winRaid(world, [a]);
    until(world, () => eventsOf(world.log, 'events.reward_delivered').length > 0, slowTicks + 100);
    // One conflict, then one retry after the slow reload landed: no stale retries in between.
    expect(failures.map((f) => f.reason)).toEqual(['conflict']);
    expect(requests).toHaveLength(2);
    expect((requests[1]?.atMs ?? 0) - (failures[0]?.atMs ?? 0)).toBeGreaterThan(
      REWARD_RETRY_WAIT_MS,
    );
    expect((requests[1]?.atMs ?? 0) - (failures[0]?.atMs ?? 0)).toBeLessThan(
      REWARD_CONFLICT_WAIT_MS,
    );
    expect(eventsOf(world.log, 'events.reward_delivered')[0]).toMatchObject({
      characterId: 'char-a',
      currency: 50,
      inventoryFailed: false,
    });
    expect(world.db.snapshotOf('char-a')?.currency).toBe(51);
  });

  it('a lost answer of a committed reward ends delivered through the claim, never twice', () => {
    const world = running({}, DRILL);
    const a = spawnPlayer(world, 'char-a', QUIET);
    emulateServerReload(world, 'char-a', a);
    const requests = rewardRequests(world);
    const failures = rewardFailures(world);
    loseNextAnswer(world, (m) => m.reason === 'event_reward');
    winRaid(world, [a]);
    const xpBefore = eventsOf(world.log, 'progression.xp_gained').filter((e) => e.source === null);
    expect(xpBefore).toEqual([]);
    until(world, () => eventsOf(world.log, 'events.reward_delivered').length > 0, 100);
    // Lost answer (db_error, the DB has it) → the retry after the wait meets the stale revision
    // (conflict) → the reload opens the last retry → already_claimed = delivered.
    expect(failures.map((f) => f.reason)).toEqual(['db_error', 'conflict', 'already_claimed']);
    expect(requests).toHaveLength(REWARD_MAX_ATTEMPTS);
    expect(requests[1]?.atMs).toBeGreaterThanOrEqual(
      (failures[0]?.atMs ?? 0) + REWARD_RETRY_WAIT_MS,
    );
    expect((requests[2]?.atMs ?? 0) - (failures[1]?.atMs ?? 0)).toBeLessThan(REWARD_RETRY_WAIT_MS);
    expect(eventsOf(world.log, 'events.reward_delivered')).toMatchObject([
      {
        characterId: 'char-a',
        xp: 100,
        currency: 50,
        items: [{ itemId: 'item.test_cap', qty: 1 }],
      },
    ]);
    expect(eventsOf(world.log, 'events.reward_delivered')[0]?.inventoryFailed).toBe(false);
    // Exactly once: one claim, one ledger booking, one XP grant; the sim view follows the DB.
    expect(world.db.lootKeys()).toEqual(['event:1:char-a']);
    const rows = world.db.ledgerOf('char-a').filter((r) => r.reason === 'event_reward');
    expect(rows.filter((r) => r.op === 'currency').map((r) => r.currencyDelta)).toEqual([50]);
    expect(rows.filter((r) => r.op === 'create').map((r) => r.itemId)).toEqual(['item.test_cap']);
    expect(eventsOf(world.log, 'progression.xp_gained').filter((e) => e.source === null)).toEqual([
      expect.objectContaining({ entity: a, xp: 100, sp: 10 }),
    ]);
    const snapshot = inventorySnapshotOf(world.sim.world, a);
    expect(snapshot?.currency).toBe(50);
    expect(snapshot?.items.map((i) => i.itemId)).toEqual(['item.test_cap']);
    runTicks(world.sim, 50);
    expect(eventsOf(world.log, 'events.reward_delivered')).toHaveLength(1);
    expect(pendingEventRewards(world.sim.world)).toEqual([]);
  });

  it('db errors are retried REWARD_MAX_ATTEMPTS times (never in the failing step), then only XP', () => {
    const world = running({}, DRILL);
    const a = spawnPlayer(world, 'char-a', QUIET);
    const requests = rewardRequests(world);
    const failures = rewardFailures(world);
    // Fail every reward transaction.
    world.sim.bus.on('inventory.mutation_requested', ({ mutation }) => {
      if (mutation.reason === 'event_reward') world.db.failNext('db_error');
    });
    world.db.failNext('db_error');
    winRaid(world, [a]);
    const ticksPerWait = REWARD_RETRY_WAIT_MS / world.sim.tickMs;
    until(
      world,
      () => eventsOf(world.log, 'events.reward_delivered').length > 0,
      REWARD_MAX_ATTEMPTS * (ticksPerWait + 2),
    );
    expect(requests).toHaveLength(REWARD_MAX_ATTEMPTS);
    expect(failures.map((f) => f.reason)).toEqual(Array(REWARD_MAX_ATTEMPTS).fill('db_error'));
    // The view never changed (db_error reloads nothing): each retry waits the full bound.
    for (let i = 1; i < REWARD_MAX_ATTEMPTS; i++) {
      expect(requests[i]?.atMs).toBe((failures[i - 1]?.atMs ?? 0) + REWARD_RETRY_WAIT_MS);
    }
    expect(eventsOf(world.log, 'events.reward_delivered')).toMatchObject([
      { characterId: 'char-a', xp: 100, currency: 0, items: [], inventoryFailed: true },
    ]);
    expect(inventorySnapshotOf(world.sim.world, a)?.currency).toBe(0);
    expect(pendingEventRewards(world.sim.world)).toEqual([]);
  });

  it('invalid_state is not retried: the same ops would be refused again, so only XP at once', () => {
    const world = running({}, DRILL);
    const a = spawnPlayer(world, 'char-a', QUIET);
    const requests = rewardRequests(world);
    const failures = rewardFailures(world);
    world.db.failNext('invalid_state');
    winRaid(world, [a]);
    until(world, () => eventsOf(world.log, 'events.reward_delivered').length > 0, 20);
    expect(requests).toHaveLength(1);
    expect(failures.map((f) => f.reason)).toEqual(['invalid_state']);
    expect(eventsOf(world.log, 'events.reward_delivered')).toMatchObject([
      { characterId: 'char-a', xp: 100, currency: 0, items: [], inventoryFailed: true },
    ]);
    expect(pendingEventRewards(world.sim.world)).toEqual([]);
  });
});

describe('events: a reward commit after the despawn', () => {
  /** Wins the drill with `a`, steps until the reward transaction is in flight, then despawns `a`. */
  function inFlightThenDespawn(world: M5World, a: EntityId): void {
    winRaid(world, [a]);
    until(
      world,
      () =>
        eventsOf(world.log, 'inventory.mutation_requested').some(
          (m) => m.mutation.reason === 'event_reward',
        ),
      20,
    );
    expect(run(world, despawn('char-a'))).toEqual({ ok: true });
  }

  it('keeps the XP until the rejoin and reports only what was granted', () => {
    const world = running({ commit: { delayTicks: 4 } }, DRILL);
    const a = spawnPlayer(world, 'char-a', QUIET);
    inFlightThenDespawn(world, a);
    runTicks(world.sim, 10);
    // The inventory part is committed, the XP waits: nothing is reported yet.
    expect(world.db.lootKeys()).toEqual(['event:1:char-a']);
    expect(eventsOf(world.log, 'events.reward_delivered')).toEqual([]);
    expect(pendingEventRewards(world.sim.world).map((p) => p.characterId)).toEqual(['char-a']);
    const gainedBefore = eventsOf(world.log, 'progression.xp_gained').length;
    const back = spawnPlayer(world, 'char-a', {
      ...QUIET,
      inventory: world.db.snapshotOf('char-a'),
    });
    runTicks(world.sim, 2);
    expect(eventsOf(world.log, 'events.reward_delivered')).toMatchObject([
      { characterId: 'char-a', entity: back, xp: 100, sp: 10, currency: 50, xpForfeited: false },
    ]);
    // The XP/SP really came, to the new entity.
    expect(
      eventsOf(world.log, 'progression.xp_gained')
        .slice(gainedBefore)
        .map((e) => [e.entity, e.xp, e.sp, e.source]),
    ).toEqual([[back, 100, 10, null]]);
    expect(pendingEventRewards(world.sim.world)).toEqual([]);
    // Exactly once: one claim, one transaction.
    expect(
      eventsOf(world.log, 'inventory.mutation_requested').filter(
        (m) => m.mutation.reason === 'event_reward',
      ),
    ).toHaveLength(1);
  });

  it('reports the XP forfeited (0) when the character stays away past hold_s', () => {
    const world = running({ commit: { delayTicks: 4 } }, DRILL);
    const a = spawnPlayer(world, 'char-a', QUIET);
    inFlightThenDespawn(world, a);
    until(world, () => eventsOf(world.log, 'events.reward_delivered').length > 0, 600);
    expect(eventsOf(world.log, 'events.reward_delivered')).toMatchObject([
      { characterId: 'char-a', entity: 0, xp: 0, sp: 0, currency: 50, xpForfeited: true },
    ]);
    expect(pendingEventRewards(world.sim.world)).toEqual([]);
    spawnPlayer(world, 'char-a', { ...QUIET, inventory: world.db.snapshotOf('char-a') });
    runTicks(world.sim, 5);
    expect(eventsOf(world.log, 'events.reward_delivered')).toHaveLength(1);
  });
});

describe('events: xp boost', () => {
  it('clamps, refuses factors above max_factor and reports only changes', () => {
    const world = eventsWorld();
    expect(run(world, boost(2.04))).toEqual({ ok: true });
    expect(xpBoostOf(world.sim.world)).toEqual({ factor: 2, source: 'manual' });
    expect(run(world, boost(2, 'manual'))).toEqual({ ok: true });
    expect(run(world, boost(2, 'schedule'))).toEqual({ ok: true });
    expect(run(world, boost(3.5))).toEqual({ ok: false, reason: 'invalid_factor' });
    expect(run(world, boost(0.5))).toEqual({ ok: false, reason: 'invalid_payload' });
    expect(run(world, { ...boost(2), actor: 1 })).toEqual({ ok: false, reason: 'forbidden' });
    expect(run(world, boost(1, 'manual'))).toEqual({ ok: true });
    expect(xpBoostOf(world.sim.world)).toEqual({ factor: 1, source: null });
    expect(eventsOf(world.log, 'events.xp_boost_changed')).toEqual([
      { factor: 2, previous: 1, source: 'manual' },
      { factor: 2, previous: 2, source: 'schedule' },
      { factor: 1, previous: 2, source: null },
    ]);
  });

  it('without an events part only factor 1 is accepted', () => {
    const world = eventsWorld({ events: null });
    expect(run(world, boost(2))).toEqual({ ok: false, reason: 'events_disabled' });
    expect(run(world, boost(1, null))).toEqual({ ok: true });
    expect(eventsOf(world.log, 'events.xp_boost_changed')).toEqual([]);
  });

  it('doubles the kill XP (not SP, not the event reward)', () => {
    const world = running({}, DRILL);
    const a = spawnPlayer(world, 'char-a', QUIET);
    expect(run(world, boost(2))).toEqual({ ok: true });
    winRaid(world, [a]);
    runTicks(world.sim, 3);
    expect(eventsOf(world.log, 'progression.xp_gained').map((e) => [e.xp, e.sp])).toEqual([
      [40, 2],
      [100, 10],
    ]);
  });
});

describe('spawn and ai helpers used by events', () => {
  it('event mobs get a Brain and leave loose corpses that are removed after corpse_s', () => {
    const world = running({}, DRILL);
    const a = spawnPlayer(world, 'char-a', QUIET);
    const [mob] = eventMobs(world);
    expect(world.sim.world.has(mob ?? 0, Brain)).toBe(true);
    kill(world, mob ?? 0, a);
    runTicks(world.sim, 39);
    expect(world.sim.world.exists(mob ?? 0)).toBe(true);
    world.sim.step();
    expect(world.sim.world.exists(mob ?? 0)).toBe(false);
    expect(eventsOf(world.log, 'spawn.mob_removed').map((r) => r.entity)).toEqual([mob]);
  });

  it('the zone populate of other mobs is unaffected by event mobs', () => {
    const world = eventsWorld({
      spawns: [{ mob: 'mob.test_raider', count: 1, center: { x: 150, z: 150 }, radius: 0 }],
    });
    world.sim.enqueue({
      type: SPAWN_COMMANDS.populate,
      actor: null,
      payload: { zoneId: M5_ZONE_ID },
    });
    world.sim.step();
    run(world, start(DRILL));
    const slots = world.sim.world.query(Mob).map((e) => world.sim.world.require(e, Mob).slot);
    expect(slots).toEqual([0, -1]);
  });
});

function despawn(characterId: string): Command {
  return {
    type: PRESENCE_COMMANDS.despawn,
    actor: null,
    payload: { characterId, reason: 'leave' },
  };
}

// Keep the test content honest: TEST_EVENTS is a valid events part.
it('TEST_EVENTS parses with EventsContentSchema', async () => {
  const { EventsContentSchema } = await import('@ronnage/content-schema');
  expect(EventsContentSchema.parse(TEST_EVENTS)).toEqual(TEST_EVENTS);
});
