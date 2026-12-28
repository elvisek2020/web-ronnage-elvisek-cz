/**
 * Scenario tests for the M4.10 automatic loot pickup and the expiry warning (ADR 0035,
 * docs/milestones/M4.10.md §4.4): "given seed 42, an open test zone with passive test mobs and
 * deterministic drop tables, when players stand next to drops (the fake InventoryService commits or
 * refuses), then the automatic pickup claims them through the ledger path, one per player and tick,
 * within `auto_pickup_radius_m`, respecting loot rights, the bag, pending mutations, manual
 * approaches and death". Never the real game content; the manual clock drives every timer.
 */
import { describe, expect, it } from 'vitest';
import type { Command, CommandResult, EmittedEvent, EntityId } from '../../core';
import { contextOf, createTestSimulation, runTicks } from '../../testing';
import { autoCommitInventory } from '../../testing/inventory';
import {
  COIN_TABLE,
  eventsOf,
  M5_MODULES,
  M5_ZONE_ID,
  m5Content,
  m5Mob,
  m5World,
  RICH_TABLE,
  spawnPlayer,
  testInventory,
  type M5ContentOptions,
  type M5World,
} from '../../testing/inventory-fixture';
import { branchesModule } from '../branches';
import { AutoAttack, COMBAT_COMMANDS } from '../combat';
import { effectsModule } from '../effects';
import {
  DeferredIntent,
  INVENTORY_COMMANDS,
  inventorySnapshotOf,
  isBackgroundPending,
  isInventoryBusy,
} from '../inventory';
import { PRESENCE_COMMANDS } from '../presence';
import { isSitting, REST_COMMANDS, restModule } from '../rest';
import { gmModule } from '../gm';
import { hazardsModule } from '../hazards';
import { marksModule } from '../marks';
import { skillsModule } from '../skills';
import { Position } from '../spatial';
import { Mob, SPAWN_COMMANDS } from '../spawn';
import { applyDamage } from '../vitals';
import {
  AutoLoot,
  autoLootEnabled,
  Loot,
  LOOT_COMMANDS,
  LootApproach,
  LootDeferred,
  lootOf,
} from './index';
import { lootStateOf } from './state';

const RABBIT = m5Mob('mob.test_rabbit', RICH_TABLE.id);
const HARE = m5Mob('mob.test_hare', RICH_TABLE.id);
const COINER = m5Mob('mob.test_coiner', COIN_TABLE.id);
const TANK = m5Mob('mob.test_tank', undefined, { hp: 100_000 });

/** The content numbers of content/balance.yaml (M4.10) instead of the M5 test values. */
const CONTENT_LOOT = { protect_s: 10, despawn_s: 15 } as const;

/** Rabbit at (60, 50), hare at (80, 50), coiner at (100, 50), tank at (62.5, 50). */
function autoWorld(options: M5ContentOptions & { delayTicks?: number; seed?: number } = {}) {
  return m5World({
    mobs: [RABBIT, HARE, COINER, TANK],
    spawns: [
      { mob: RABBIT.id, count: 1, center: { x: 60, z: 50 }, radius: 0 },
      { mob: HARE.id, count: 1, center: { x: 80, z: 50 }, radius: 0 },
      { mob: COINER.id, count: 1, center: { x: 100, z: 50 }, radius: 0 },
      { mob: TANK.id, count: 1, center: { x: 62.5, z: 50 }, radius: 0 },
    ],
    ...options,
    ...(options.delayTicks !== undefined ? { commit: { delayTicks: options.delayTicks } } : {}),
  });
}

function mobOf(world: M5World, templateId: string): EntityId {
  const entity = world.sim.world
    .query(Mob)
    .find((e) => world.sim.world.require(e, Mob).templateId === templateId);
  if (entity === undefined) throw new Error(`no ${templateId}`);
  return entity;
}

/** Kills a mob with one hit of `source` (between steps) and returns the new drops. */
function kill(world: M5World, templateId: string, source: EntityId | null): EntityId[] {
  const before = new Set(world.sim.world.query(Loot));
  applyDamage(contextOf(world.sim), mobOf(world, templateId), 10_000, source);
  return world.sim.world.query(Loot).filter((e) => !before.has(e));
}

function run(world: M5World, command: Command): CommandResult {
  world.sim.enqueue(command);
  const outcome = world.sim.step().commands.find((c) => c.command === command);
  if (!outcome) throw new Error('not dispatched');
  return outcome.result;
}

const setAuto = (actor: EntityId | null, payload: unknown): Command => ({
  type: LOOT_COMMANDS.setAuto,
  actor,
  payload,
});

const holdings = (world: M5World, entity: EntityId) => {
  const snapshot = inventorySnapshotOf(world.sim.world, entity);
  return {
    currency: snapshot?.currency ?? 0,
    items: Object.fromEntries((snapshot?.items ?? []).map((i) => [i.itemId, i.qty])),
  };
};

/** Every event from now on with the tick it was emitted in. */
function tickLog(world: M5World): Array<{ tick: number; nowMs: number; event: EmittedEvent }> {
  const log: Array<{ tick: number; nowMs: number; event: EmittedEvent }> = [];
  world.sim.bus.onAny((event) =>
    log.push({ tick: world.sim.clock.tick, nowMs: world.sim.clock.nowMs, event }),
  );
  return log;
}

const positionOf = (world: M5World, entity: EntityId) => world.sim.world.require(entity, Position);

describe('loot.set_auto', () => {
  it('validates the payload and the actor, is idempotent and allowed while dead', () => {
    const world = autoWorld();
    const a = spawnPlayer(world, 'char-a', { x: 30, z: 30 });
    expect(autoLootEnabled(world.sim.world, a)).toBe(true);
    expect(world.sim.world.has(a, AutoLoot)).toBe(false);
    expect(run(world, setAuto(a, {}))).toEqual({ ok: false, reason: 'invalid_payload' });
    expect(run(world, setAuto(a, { on: 'yes' }))).toEqual({ ok: false, reason: 'invalid_payload' });
    expect(run(world, setAuto(a, { on: true, extra: 1 }))).toEqual({
      ok: false,
      reason: 'invalid_payload',
    });
    expect(run(world, setAuto(null, { on: true }))).toEqual({
      ok: false,
      reason: 'invalid_actor',
    });
    expect(run(world, setAuto(mobOf(world, RABBIT.id), { on: true }))).toEqual({
      ok: false,
      reason: 'invalid_actor',
    });
    expect(run(world, setAuto(9999, { on: true }))).toEqual({ ok: false, reason: 'invalid_actor' });
    expect(run(world, setAuto(a, { on: false }))).toEqual({ ok: true });
    expect(run(world, setAuto(a, { on: false }))).toEqual({ ok: true });
    expect(world.sim.world.get(a, AutoLoot)).toEqual({ on: false });
    expect(autoLootEnabled(world.sim.world, a)).toBe(false);
    applyDamage(contextOf(world.sim), a, 10_000, null);
    expect(run(world, setAuto(a, { on: true }))).toEqual({ ok: true });
    expect(autoLootEnabled(world.sim.world, a)).toBe(true);
    expect(autoLootEnabled(world.sim.world, 9999)).toBe(false);
  });
});

describe('automatic pickup', () => {
  it('is on by default: picks up the own drops in range without any pickup command', () => {
    const world = autoWorld();
    const a = spawnPlayer(world, 'char-a', { x: 59.5, z: 50 });
    const dropped = kill(world, RABBIT.id, a);
    expect(dropped).toHaveLength(3);
    runTicks(world.sim, 5);
    expect(holdings(world, a)).toEqual({
      currency: 5,
      items: { 'item.test_fur': 2, 'item.test_sword': 1 },
    });
    expect(world.sim.world.query(Loot)).toEqual([]);
    const claimed = eventsOf(world.log, 'loot.claimed');
    expect(claimed).toHaveLength(3);
    expect(claimed.every((c) => c.auto === true && c.by === a)).toBe(true);
    const picked = eventsOf(world.log, 'loot.picked_up');
    expect(picked.map((p) => [p.itemId, p.qty, p.auto])).toEqual(
      expect.arrayContaining([
        ['currency.test_coin', 5, true],
        ['item.test_fur', 2, true],
        ['item.test_sword', 1, true],
      ]),
    );
    expect(picked).toHaveLength(3);
    // Through the ledger path: one loot mutation per drop, one claim key per drop.
    const mutations = eventsOf(world.log, 'inventory.mutation_requested').map((e) => e.mutation);
    expect(mutations.map((m) => [m.reason, m.loot?.lootId])).toEqual(
      expect.arrayContaining(dropped.map((d) => ['loot', d])),
    );
    expect([...world.db.lootKeys()].sort()).toEqual(dropped.map((d) => `run:${d}`).sort());
    expect(world.db.ledgerOf('char-a').filter((r) => r.reason === 'loot')).not.toHaveLength(0);
  });

  it('claims the nearest drop first, one claim per tick, the next one in the commit step', () => {
    const world = autoWorld();
    const a = spawnPlayer(world, 'char-a', { x: 59.5, z: 50 });
    const dropped = kill(world, RABBIT.id, a);
    const p = positionOf(world, a);
    const byDistance = [...dropped].sort((x, y) => {
      const px = positionOf(world, x);
      const py = positionOf(world, y);
      return Math.hypot(px.x - p.x, px.z - p.z) - Math.hypot(py.x - p.x, py.z - p.z) || x - y;
    });
    const log = tickLog(world);
    runTicks(world.sim, 5);
    const claims = log.filter((l) => l.event.type === 'loot.claimed');
    const commits = log.filter((l) => l.event.type === 'inventory.committed');
    expect(claims.map((c) => (c.event.payload as { entity: EntityId }).entity)).toEqual(byDistance);
    // Consecutive ticks: the commit step of one drop claims the next (commit first, then systems).
    const ticks = claims.map((c) => c.tick);
    expect(ticks[1]).toBe((ticks[0] ?? 0) + 1);
    expect(ticks[2]).toBe((ticks[1] ?? 0) + 1);
    expect(commits.map((c) => c.tick)).toEqual([ticks[1], ticks[2], (ticks[2] ?? 0) + 1]);
    expect(new Set(ticks).size).toBe(3);
  });

  it('a pending mutation (busy) waits: the next claim comes in the step of the commit', () => {
    const world = autoWorld({ delayTicks: 3 });
    const a = spawnPlayer(world, 'char-a', { x: 59.5, z: 50 });
    kill(world, RABBIT.id, a);
    const log = tickLog(world);
    world.sim.step();
    expect(isInventoryBusy(world.sim.world, a)).toBe(true);
    expect(eventsOf(world.log, 'loot.claimed')).toHaveLength(1);
    runTicks(world.sim, 3); // still pending
    expect(eventsOf(world.log, 'loot.claimed')).toHaveLength(1);
    world.sim.step(); // commit + the next claim
    expect(eventsOf(world.log, 'loot.claimed')).toHaveLength(2);
    const commitTick = log.find((l) => l.event.type === 'inventory.committed')?.tick;
    expect(log.filter((l) => l.event.type === 'loot.claimed').map((l) => l.tick)).toEqual([
      (commitTick ?? 0) - 4,
      commitTick,
    ]);
    runTicks(world.sim, 12);
    expect(holdings(world, a).currency).toBe(5);
    expect(world.sim.world.query(Loot)).toEqual([]);
    expect(eventsOf(world.log, 'loot.pickup_failed')).toEqual([]);
  });

  it('set_auto off stops it, on resumes it', () => {
    const world = autoWorld();
    const a = spawnPlayer(world, 'char-a', { x: 59.5, z: 50 });
    expect(run(world, setAuto(a, { on: false }))).toEqual({ ok: true });
    const dropped = kill(world, RABBIT.id, a);
    runTicks(world.sim, 20);
    expect(eventsOf(world.log, 'loot.claimed')).toEqual([]);
    expect(world.sim.world.query(Loot)).toEqual(dropped);
    expect(run(world, setAuto(a, { on: true }))).toEqual({ ok: true });
    runTicks(world.sim, 4);
    expect(world.sim.world.query(Loot)).toEqual([]);
    expect(holdings(world, a).currency).toBe(5);
  });

  it('radius edge: 3.49 m is picked up, 3.6 m is not (no walking)', () => {
    const world = autoWorld();
    const [coins] = kill(world, COINER.id, null) as [EntityId];
    const drop = positionOf(world, coins);
    const far = spawnPlayer(world, 'char-far', { x: drop.x + 3.6, z: drop.z });
    expect(
      Math.hypot(positionOf(world, far).x - drop.x, positionOf(world, far).z - drop.z),
    ).toBeCloseTo(3.6, 9);
    runTicks(world.sim, 5);
    expect(eventsOf(world.log, 'loot.claimed')).toEqual([]);
    expect(positionOf(world, far)).toMatchObject({ x: drop.x + 3.6, z: drop.z });
    expect(eventsOf(world.log, 'movement.started')).toEqual([]);
    const near = spawnPlayer(world, 'char-near', { x: drop.x - 3.49, z: drop.z });
    expect(eventsOf(world.log, 'loot.claimed')).toEqual([
      { entity: coins, by: near, mutationId: 1, auto: true },
    ]);
    world.sim.step();
    expect(holdings(world, near).currency).toBe(3);
    expect(holdings(world, far).currency).toBe(0);
  });

  it('leaves another player’s protected drop alone and takes it after protect_s', () => {
    const world = autoWorld({ loot: CONTENT_LOOT });
    const owner = spawnPlayer(world, 'char-owner', { x: 20, z: 20 });
    const b = spawnPlayer(world, 'char-b', { x: 59.5, z: 50 });
    const dropped = kill(world, RABBIT.id, owner);
    const protectUntil = lootOf(world.sim.world, dropped[0] ?? 0)?.protectUntilMs ?? 0;
    expect(protectUntil).toBe(world.sim.clock.nowMs + 10_000);
    runTicks(world.sim, 99);
    expect(world.sim.clock.nowMs).toBeLessThan(protectUntil);
    expect(eventsOf(world.log, 'loot.claimed')).toEqual([]);
    expect(eventsOf(world.log, 'loot.pickup_failed')).toEqual([]);
    world.sim.step(); // reaches protectUntil: the drops are free now
    expect(world.sim.clock.nowMs).toBe(protectUntil);
    expect(eventsOf(world.log, 'loot.claimed')).toMatchObject([{ by: b, auto: true }]);
    runTicks(world.sim, 4);
    expect(holdings(world, b)).toEqual({
      currency: 5,
      items: { 'item.test_fur': 2, 'item.test_sword': 1 },
    });
    expect(holdings(world, owner).currency).toBe(0);
  });

  it('two players next to the same unowned drop: the lower entity id claims it, once', () => {
    const world = autoWorld();
    const a = spawnPlayer(world, 'char-a', { x: 99.5, z: 50 });
    const b = spawnPlayer(world, 'char-b', { x: 100.5, z: 50 });
    expect(a).toBeLessThan(b);
    const [coins] = kill(world, COINER.id, null) as [EntityId];
    runTicks(world.sim, 3);
    expect(eventsOf(world.log, 'loot.claimed')).toEqual([
      { entity: coins, by: a, mutationId: 1, auto: true },
    ]);
    expect(eventsOf(world.log, 'loot.picked_up')).toHaveLength(1);
    expect(holdings(world, a).currency).toBe(3);
    expect(holdings(world, b).currency).toBe(0);
    expect(world.db.lootKeys()).toEqual([`run:${coins}`]);
  });

  it('a manual approach wins: no automatic claim while LootApproach is set', () => {
    const world = autoWorld();
    const a = spawnPlayer(world, 'char-a', { x: 59.5, z: 50 });
    const rabbitDrops = kill(world, RABBIT.id, null);
    const hareDrops = kill(world, HARE.id, null);
    const target = hareDrops[0] ?? 0;
    // The manual pickup is dispatched before the systems of the same step: the approach starts and
    // the automatic pickup skips the rabbit drops right next to the player.
    expect(
      run(world, { type: LOOT_COMMANDS.pickup, actor: a, payload: { lootId: target } }),
    ).toEqual({ ok: true });
    expect(world.sim.world.get(a, LootApproach)).toMatchObject({ lootId: target });
    expect(eventsOf(world.log, 'loot.claimed')).toEqual([]);
    for (let i = 0; i < 60 && world.sim.world.has(a, LootApproach); i++) world.sim.step();
    const claims = eventsOf(world.log, 'loot.claimed');
    expect(claims[0]).toEqual({ entity: target, by: a, mutationId: 1 });
    expect(claims.slice(1).every((c) => c.auto === true)).toBe(true);
    runTicks(world.sim, 6);
    // The rest of the hare drops follow automatically; the rabbit drops stayed behind.
    expect(hareDrops.every((d) => !world.sim.world.exists(d))).toBe(true);
    expect(rabbitDrops.every((d) => world.sim.world.exists(d))).toBe(true);
  });

  it('a dead character picks up nothing', () => {
    const world = autoWorld();
    const a = spawnPlayer(world, 'char-a', { x: 59.5, z: 50 });
    applyDamage(contextOf(world.sim), a, 10_000, null);
    kill(world, RABBIT.id, null);
    runTicks(world.sim, 10);
    expect(eventsOf(world.log, 'loot.claimed')).toEqual([]);
    expect(world.sim.world.query(Loot)).toHaveLength(3);
  });

  it('full bag: the drops stay, one quiet inventory_full per drop, money still fits', () => {
    const world = autoWorld({ bagSlots: 1 });
    const a = spawnPlayer(world, 'char-a', {
      x: 59.5,
      z: 50,
      inventory: testInventory([['bag:0', 'item.test_cap']]),
    });
    const [coins, fur, sword] = kill(world, RABBIT.id, a) as [EntityId, EntityId, EntityId];
    runTicks(world.sim, 20);
    expect(holdings(world, a)).toEqual({ currency: 5, items: { 'item.test_cap': 1 } });
    expect(world.sim.world.exists(coins)).toBe(false);
    expect(world.sim.world.query(Loot)).toEqual([fur, sword]);
    const failed = eventsOf(world.log, 'loot.pickup_failed');
    expect(failed).toHaveLength(2);
    expect(failed).toEqual(
      expect.arrayContaining([
        { entity: a, lootId: fur, reason: 'inventory_full', auto: true },
        { entity: a, lootId: sword, reason: 'inventory_full', auto: true },
      ]),
    );
    // Switching off and on again forgets the notices: one more line per drop, then quiet again.
    expect(run(world, setAuto(a, { on: false }))).toEqual({ ok: true });
    expect(run(world, setAuto(a, { on: true }))).toEqual({ ok: true });
    runTicks(world.sim, 10);
    expect(eventsOf(world.log, 'loot.pickup_failed')).toHaveLength(4);
    // A removed drop leaves the memory.
    expect(lootStateOf(world.sim.world).autoFullNotified.get(a)).toEqual(new Set([fur, sword]));
    runTicks(world.sim, 1200); // despawn_s 120 (test rules)
    expect(world.sim.world.query(Loot)).toEqual([]);
    expect(lootStateOf(world.sim.world).autoFullNotified.get(a)?.size ?? 0).toBe(0);
    expect(eventsOf(world.log, 'loot.pickup_failed')).toHaveLength(4);
  });

  it('a destroyed player is forgotten by the bag-full memory', () => {
    const world = autoWorld({ bagSlots: 1 });
    const a = spawnPlayer(world, 'char-a', {
      x: 59.5,
      z: 50,
      inventory: testInventory([['bag:0', 'item.test_cap']]),
    });
    kill(world, RABBIT.id, a);
    runTicks(world.sim, 5);
    expect(lootStateOf(world.sim.world).autoFullNotified.has(a)).toBe(true);
    world.sim.enqueue({
      type: PRESENCE_COMMANDS.despawn,
      actor: null,
      payload: { characterId: 'char-a', reason: 'leave' },
    });
    world.sim.step();
    expect(world.sim.world.exists(a)).toBe(false);
    expect(lootStateOf(world.sim.world).autoFullNotified.has(a)).toBe(false);
  });

  it('a claim keeps the auto-attack running and never moves the character', () => {
    const world = autoWorld();
    const a = spawnPlayer(world, 'char-a', { x: 61, z: 50, autoLoot: false });
    const tank = mobOf(world, TANK.id);
    expect(
      run(world, { type: COMBAT_COMMANDS.attack, actor: a, payload: { entityId: tank, seq: 1 } }),
    ).toEqual({ ok: true });
    runTicks(world.sim, 3);
    expect(world.sim.world.get(a, AutoAttack)?.target).toBe(tank);
    const before = { ...positionOf(world, a) };
    const dropped = kill(world, RABBIT.id, null);
    const log = tickLog(world);
    expect(run(world, setAuto(a, { on: true }))).toEqual({ ok: true });
    runTicks(world.sim, 5);
    expect(dropped.every((d) => !world.sim.world.exists(d))).toBe(true);
    expect(eventsOf(world.log, 'loot.claimed').every((c) => c.auto === true)).toBe(true);
    expect(world.sim.world.get(a, AutoAttack)?.target).toBe(tank);
    const types = log.map((l) => l.event.type);
    expect(types).not.toContain('combat.auto_attack_stopped');
    expect(
      log.filter(
        (l) =>
          (l.event.type === 'movement.started' || l.event.type === 'movement.stopped') &&
          (l.event.payload as { entity: EntityId }).entity === a,
      ),
    ).toEqual([]);
    expect(positionOf(world, a)).toMatchObject({ x: before.x, z: before.z });
  });

  it('a seated character picks up without standing up', () => {
    const rabbit = m5Mob('mob.test_rabbit', RICH_TABLE.id);
    const sim = createTestSimulation({
      modules: [
        ...M5_MODULES,
        effectsModule,
        gmModule,
        hazardsModule,
        marksModule,
        branchesModule,
        skillsModule,
        restModule,
      ],
      seed: 42,
      content: m5Content({
        mobs: [rabbit],
        spawns: [{ mob: rabbit.id, count: 1, center: { x: 60, z: 50 }, radius: 0 }],
      }),
    });
    const db = autoCommitInventory(sim);
    const log: EmittedEvent[] = [];
    sim.bus.onAny((event) => log.push(event));
    sim.enqueue({ type: SPAWN_COMMANDS.populate, actor: null, payload: { zoneId: M5_ZONE_ID } });
    sim.step();
    const world: M5World = { sim, db, log };
    const a = spawnPlayer(world, 'char-a', { x: 59.5, z: 50 });
    expect(run(world, { type: REST_COMMANDS.sit, actor: a, payload: { sit: true } })).toEqual({
      ok: true,
    });
    kill(world, rabbit.id, null);
    runTicks(world.sim, 5);
    expect(world.sim.world.query(Loot)).toEqual([]);
    expect(holdings(world, a).currency).toBe(5);
    expect(isSitting(world.sim.world, a)).toBe(true);
    expect(eventsOf(log, 'rest.sit_changed').filter((e) => !e.sitting)).toEqual([]);
  });

  it('two runs with the same seed produce the same reports', () => {
    const session = () => {
      const world = autoWorld({ delayTicks: 1 });
      const a = spawnPlayer(world, 'char-a', { x: 59.5, z: 50 });
      const b = spawnPlayer(world, 'char-b', { x: 60.5, z: 50.5 });
      const reports = [];
      for (let i = 0; i < 200; i++) {
        if (i === 3) applyDamage(contextOf(world.sim), mobOf(world, RABBIT.id), 10_000, a);
        if (i === 5) applyDamage(contextOf(world.sim), mobOf(world, COINER.id), 10_000, null);
        if (i === 7) world.sim.enqueue(setAuto(b, { on: false }));
        if (i === 50) world.sim.enqueue(setAuto(b, { on: true }));
        reports.push(world.sim.step());
      }
      return JSON.stringify(reports);
    };
    expect(session()).toBe(session());
  });
});

describe('expiry warning', () => {
  it('loot.expiring exactly once at despawn − expiry_warning_s, removal at despawn_s (15 s)', () => {
    const world = autoWorld({ loot: CONTENT_LOOT });
    spawnPlayer(world, 'char-far', { x: 20, z: 20 });
    const dropped = kill(world, RABBIT.id, null);
    const despawnAt = lootOf(world.sim.world, dropped[0] ?? 0)?.despawnAtMs ?? 0;
    expect(despawnAt).toBe(world.sim.clock.nowMs + 15_000);
    const log = tickLog(world);
    runTicks(world.sim, 160);
    const expiring = log.filter((l) => l.event.type === 'loot.expiring');
    expect(expiring.map((l) => (l.event.payload as { entity: EntityId }).entity).sort()).toEqual(
      [...dropped].sort(),
    );
    expect(expiring.every((l) => l.nowMs === despawnAt - 5_000)).toBe(true);
    const removed = log.filter((l) => l.event.type === 'loot.removed');
    expect(removed.map((l) => l.event.payload)).toEqual(
      dropped.map((entity) => ({ entity, reason: 'despawned' })),
    );
    expect(removed.every((l) => l.nowMs === despawnAt)).toBe(true);
  });

  it('a claimed drop is warned too but stays until its commit', () => {
    const world = autoWorld({ loot: CONTENT_LOOT });
    const a = spawnPlayer(world, 'char-a', { x: 59.5, z: 50, autoLoot: false });
    const [coins] = kill(world, RABBIT.id, a) as [EntityId];
    const despawnAt = lootOf(world.sim.world, coins)?.despawnAtMs ?? 0;
    runTicks(world.sim, 90);
    world.db.setDelayTicks(80);
    expect(
      run(world, { type: LOOT_COMMANDS.pickup, actor: a, payload: { lootId: coins } }),
    ).toEqual({ ok: true });
    while (world.sim.clock.nowMs < despawnAt + 1_000) world.sim.step();
    expect(eventsOf(world.log, 'loot.expiring').map((e) => e.entity)).toContain(coins);
    expect(lootOf(world.sim.world, coins)).toMatchObject({ expiryWarned: true, claimAuto: false });
    expect(world.sim.world.exists(coins)).toBe(true);
    runTicks(world.sim, 80);
    expect(world.sim.world.exists(coins)).toBe(false);
    expect(eventsOf(world.log, 'loot.removed').find((r) => r.entity === coins)).toEqual({
      entity: coins,
      reason: 'picked_up',
    });
    expect(eventsOf(world.log, 'loot.expiring').filter((e) => e.entity === coins)).toHaveLength(1);
  });
});

describe('player intents first (review correctness-1)', () => {
  /** A hurt fighter next to the rabbit with two draughts (`inst-1`) and a cap (`inst-2`). */
  function hurtPlayer(world: M5World): EntityId {
    const a = spawnPlayer(world, 'char-a', {
      x: 59.5,
      z: 50,
      inventory: testInventory([
        ['bag:0', 'item.test_draught', 2],
        ['bag:1', 'item.test_cap'],
      ]),
    });
    applyDamage(contextOf(world.sim), a, 50, null);
    return a;
  }
  const use = (actor: EntityId, instanceId = 'inst-1'): Command => ({
    type: INVENTORY_COMMANDS.use,
    actor,
    payload: { instanceId },
  });

  it('item_use during the automatic collection is deferred, runs before the next claim', () => {
    const world = autoWorld({ delayTicks: 2 });
    const a = hurtPlayer(world);
    kill(world, RABBIT.id, a);
    const log = tickLog(world);
    world.sim.step(); // first automatic claim (background)
    expect(isBackgroundPending(world.sim.world, a)).toBe(true);
    expect(run(world, use(a))).toEqual({ ok: true }); // accepted, waits
    expect(world.sim.world.has(a, DeferredIntent)).toBe(true);
    runTicks(world.sim, 20);
    const requested = log
      .filter((l) => l.event.type === 'inventory.mutation_requested')
      .map(
        (l) => (l.event.payload as { mutation: { reason: string; background?: true } }).mutation,
      );
    // auto claim → the deferred use → the remaining automatic claims.
    expect(requested.map((m) => [m.reason, m.background === true])).toEqual([
      ['loot', true],
      ['use', false],
      ['loot', true],
      ['loot', true],
    ]);
    expect(eventsOf(world.log, 'inventory.item_used')).toHaveLength(1);
    expect(eventsOf(world.log, 'inventory.intent_rejected')).toEqual([]);
    expect(world.sim.world.has(a, DeferredIntent)).toBe(false);
    expect(holdings(world, a).items['item.test_draught']).toBe(1);
    expect(world.sim.world.query(Loot)).toEqual([]);
  });

  it('every player inventory command is deferred; a second one while one waits is busy', () => {
    const world = autoWorld({ delayTicks: 3 });
    const a = hurtPlayer(world);
    kill(world, RABBIT.id, a);
    world.sim.step();
    expect(
      run(world, { type: INVENTORY_COMMANDS.equip, actor: a, payload: { instanceId: 'inst-2' } }),
    ).toEqual({ ok: true });
    expect(run(world, use(a))).toEqual({ ok: false, reason: 'busy' });
    runTicks(world.sim, 20);
    expect(holdings(world, a).items['item.test_cap']).toBe(1);
    expect(inventorySnapshotOf(world.sim.world, a)?.items).toContainEqual(
      expect.objectContaining({ slot: 'equip:head', itemId: 'item.test_cap' }),
    );
    expect(world.sim.world.query(Loot)).toEqual([]);
  });

  it('a deferred intent refused when it runs is reported as inventory.intent_rejected', () => {
    const world = autoWorld({ delayTicks: 1 });
    const a = hurtPlayer(world);
    kill(world, RABBIT.id, a);
    world.sim.step();
    expect(run(world, use(a, 'no-such-instance'))).toEqual({ ok: true });
    runTicks(world.sim, 5);
    expect(eventsOf(world.log, 'inventory.intent_rejected')).toEqual([
      {
        entity: a,
        type: INVENTORY_COMMANDS.use,
        payload: { instanceId: 'no-such-instance' },
        reason: 'not_found',
      },
    ]);
  });

  it('a manual (non-automatic) pending mutation still answers busy (M5 unchanged)', () => {
    const world = autoWorld({ delayTicks: 3 });
    const a = spawnPlayer(world, 'char-a', {
      x: 59.5,
      z: 50,
      autoLoot: false,
      inventory: testInventory([['bag:0', 'item.test_cap']]),
    });
    const [coins] = kill(world, RABBIT.id, a) as [EntityId];
    expect(
      run(world, { type: LOOT_COMMANDS.pickup, actor: a, payload: { lootId: coins } }),
    ).toEqual({ ok: true });
    expect(
      run(world, { type: INVENTORY_COMMANDS.equip, actor: a, payload: { instanceId: 'inst-1' } }),
    ).toEqual({ ok: false, reason: 'busy' });
    expect(world.sim.world.has(a, DeferredIntent)).toBe(false);
  });

  it('a manual pickup during an automatic claim is deferred and claimed before the next one', () => {
    const world = autoWorld({ delayTicks: 2 });
    const a = spawnPlayer(world, 'char-a', { x: 59.5, z: 50 });
    const dropped = kill(world, RABBIT.id, a);
    world.sim.step();
    const first = eventsOf(world.log, 'loot.claimed')[0];
    const manual = dropped.filter((d) => d !== first?.entity).sort((x, y) => y - x)[0] as EntityId;
    expect(
      run(world, { type: LOOT_COMMANDS.pickup, actor: a, payload: { lootId: manual } }),
    ).toEqual({ ok: true });
    expect(world.sim.world.has(a, LootDeferred)).toBe(true);
    runTicks(world.sim, 20);
    const claimed = eventsOf(world.log, 'loot.claimed');
    expect(claimed.map((c) => [c.entity === manual, c.auto === true])).toEqual([
      [false, true],
      [true, false],
      [false, true],
    ]);
    expect(eventsOf(world.log, 'loot.pickup_failed')).toEqual([]);
    expect(world.sim.world.query(Loot)).toEqual([]);
  });
});

describe('failed automatic claims (review security-1)', () => {
  it('a DB failure is reported once, quietly, and the drop is not claimed automatically again', () => {
    const world = autoWorld();
    const a = spawnPlayer(world, 'char-a', { x: 59.5, z: 50 });
    const dropped = kill(world, RABBIT.id, a);
    world.db.failNext('db_error');
    runTicks(world.sim, 30);
    const failed = eventsOf(world.log, 'loot.pickup_failed');
    expect(failed).toHaveLength(1);
    expect(failed[0]).toMatchObject({ entity: a, reason: 'failed', auto: true });
    const failedDrop = failed[0]?.lootId as EntityId;
    expect(dropped).toContain(failedDrop);
    // One request for the failed drop, none after; the other drops were still picked up.
    const requests = eventsOf(world.log, 'inventory.mutation_requested').filter(
      (e) => e.mutation.loot?.lootId === failedDrop,
    );
    expect(requests).toHaveLength(1);
    expect(world.sim.world.query(Loot)).toEqual([failedDrop]);
    expect(lootStateOf(world.sim.world).autoFailed.get(a)?.has(failedDrop)).toBe(true);
    // A manual pickup still works; the memory is forgotten with the drop.
    expect(
      run(world, { type: LOOT_COMMANDS.pickup, actor: a, payload: { lootId: failedDrop } }),
    ).toEqual({ ok: true });
    runTicks(world.sim, 3);
    expect(world.sim.world.query(Loot)).toEqual([]);
    expect(lootStateOf(world.sim.world).autoFailed.get(a)?.size ?? 0).toBe(0);
  });

  it('a claim against an old bag waits for the fresh one; a DB failure stays remembered', () => {
    const world = autoWorld();
    const a = spawnPlayer(world, 'char-a', { x: 59.5, z: 50 });
    kill(world, RABBIT.id, a);
    const fail = (reason: 'db_error' | 'conflict') => {
      const before = eventsOf(world.log, 'loot.pickup_failed').length;
      world.db.failNext(reason);
      while (eventsOf(world.log, 'loot.pickup_failed').length === before) world.sim.step();
      return eventsOf(world.log, 'loot.pickup_failed').at(-1)?.lootId as EntityId;
    };
    const sick = fail('db_error');
    const stale = fail('conflict');
    runTicks(world.sim, 20);
    // Neither is tried again by itself: no storm while the bag is not read.
    expect([...world.sim.world.query(Loot)].sort()).toEqual([sick, stale].sort());
    expect(eventsOf(world.log, 'loot.pickup_failed')).toHaveLength(2);
    const snapshot = world.db.snapshotOf('char-a')!;
    expect(
      run(world, {
        type: INVENTORY_COMMANDS.reload,
        actor: null,
        payload: { entity: a, snapshot },
      }),
    ).toEqual({ ok: true });
    runTicks(world.sim, 5);
    expect(world.sim.world.query(Loot)).toEqual([sick]);
  });

  it('already_claimed of an automatic claim is quiet too', () => {
    const world = autoWorld();
    const a = spawnPlayer(world, 'char-a', { x: 59.5, z: 50 });
    kill(world, RABBIT.id, a);
    world.db.failNext('already_claimed');
    runTicks(world.sim, 10);
    expect(eventsOf(world.log, 'loot.pickup_failed')).toEqual([
      expect.objectContaining({ entity: a, reason: 'claimed', auto: true }),
    ]);
  });
});
