/**
 * M4.8 × M5 (docs/milestones/M5.md §15, ADR 0025 §8): item actions of a seated character. The
 * stand-up rules stay event driven: an auto-attack start, a skill use, a swing at the character or
 * damage stand it up. Managing the bag (equip, unequip, move, destroy) and drinking a draught
 * neither move nor fight, so they are allowed while seated and keep the character seated; a pickup
 * within reach also keeps it seated. M4.9 (ADR 0025 addendum): a pickup that needs a walk is
 * refused with `held` (the seated character is held in place, stand up first) and keeps it seated;
 * sitting down during an earlier loot walk ends it silently (no `out_of_range` failure). Never the
 * real game content. M4.10 × M4.9 (merge review): sitting down (or any own movement intent) also
 * drops a manual pickup that waits behind an automatic claim (`LootDeferred`), so it neither fails
 * loudly as `held` nor overrides the intent after the commit.
 */
import { describe, expect, it } from 'vitest';
import type { Command, CommandResult, EmittedEvent, EntityId } from '../../core';
import { contextOf, createTestSimulation } from '../../testing';
import { autoCommitInventory } from '../../testing/inventory';
import {
  eventsOf,
  M5_MODULES,
  M5_ZONE_ID,
  m5Content,
  m5Mob,
  RICH_TABLE,
  spawnPlayer,
  testInventory,
  type M5World,
} from '../../testing/inventory-fixture';
import { branchesModule } from '../branches';
import { INVENTORY_COMMANDS, inventorySnapshotOf } from '../inventory';
import { Loot, LOOT_COMMANDS, LOOT_ERRORS, LootApproach, LootDeferred } from '../loot';
import { MOVEMENT_COMMANDS, MovePath } from '../movement';
import { Position } from '../spatial';
import { effectsModule } from '../effects';
import { gmModule } from '../gm';
import { hazardsModule } from '../hazards';
import { marksModule } from '../marks';
import { skillsModule } from '../skills';
import { Mob, SPAWN_COMMANDS } from '../spawn';
import { applyDamage, CombatStats, Health, regenFactorOf } from '../vitals';
import { isSitting, REST_COMMANDS, restModule } from './index';

const RABBIT = m5Mob('mob.test_rabbit', RICH_TABLE.id);

/** The M5 world plus `rest` (and `effects` + `skills`, which `rest` depends on since M7); a rabbit with a rich drop table at (60, 50). */
function restWorld(options: { delayTicks?: number } = {}): M5World {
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
      mobs: [RABBIT],
      spawns: [{ mob: RABBIT.id, count: 1, center: { x: 60, z: 50 }, radius: 0 }],
    }),
  });
  const db = autoCommitInventory(sim, { delayTicks: options.delayTicks ?? 0 });
  const log: EmittedEvent[] = [];
  sim.bus.onAny((event) => log.push(event));
  sim.enqueue({ type: SPAWN_COMMANDS.populate, actor: null, payload: { zoneId: M5_ZONE_ID } });
  sim.step();
  return { sim, db, log };
}

function run(world: M5World, command: Command): CommandResult {
  world.sim.enqueue(command);
  const outcome = world.sim.step().commands.find((c) => c.command === command);
  if (!outcome) throw new Error('not dispatched');
  return outcome.result;
}

const cmd = (type: string, actor: EntityId, payload: unknown): Command => ({
  type,
  actor,
  payload,
});

function sit(world: M5World, entity: EntityId): void {
  expect(run(world, cmd(REST_COMMANDS.sit, entity, { sit: true }))).toEqual({ ok: true });
  expect(isSitting(world.sim.world, entity)).toBe(true);
}

const standUps = (world: M5World) =>
  eventsOf(world.log, 'rest.sit_changed').filter((e) => !e.sitting);

/** Kills the rabbit without a killer (no owner, no combat flag) and returns its drops. */
function dropRabbit(world: M5World): readonly EntityId[] {
  const rabbit = world.sim.world.query(Mob)[0];
  if (rabbit === undefined) throw new Error('no rabbit');
  applyDamage(contextOf(world.sim), rabbit, 10_000, null);
  return world.sim.world.query(Loot);
}

describe('item actions while seated (M4.8 × M5)', () => {
  it('equip, unequip, move and destroy keep the character seated', () => {
    const world = restWorld();
    const kit = testInventory([
      ['bag:0', 'item.test_sword'],
      ['bag:1', 'item.test_fur', 3],
      ['bag:2', 'item.test_cap'],
    ]);
    const a = spawnPlayer(world, 'char-a', { inventory: kit });
    sit(world, a);
    const patk = world.sim.world.require(a, CombatStats).patk;
    expect(run(world, cmd(INVENTORY_COMMANDS.equip, a, { instanceId: 'inst-1' }))).toEqual({
      ok: true,
    });
    world.sim.step();
    expect(world.sim.world.require(a, CombatStats).patk).toBeGreaterThan(patk);
    expect(run(world, cmd(INVENTORY_COMMANDS.move, a, { from: 'bag:1', to: 'bag:5' }))).toEqual({
      ok: true,
    });
    world.sim.step();
    expect(run(world, cmd(INVENTORY_COMMANDS.unequip, a, { slot: 'right_hand' }))).toEqual({
      ok: true,
    });
    world.sim.step();
    expect(run(world, cmd(INVENTORY_COMMANDS.destroy, a, { instanceId: 'inst-3' }))).toEqual({
      ok: true,
    });
    world.sim.step();
    const items = inventorySnapshotOf(world.sim.world, a)?.items ?? [];
    expect(items.map((i) => i.itemId).sort()).toEqual(['item.test_fur', 'item.test_sword']);
    expect(isSitting(world.sim.world, a)).toBe(true);
    expect(regenFactorOf(world.sim.world, a)).toBeGreaterThan(1);
    expect(standUps(world)).toEqual([]);
  });

  it('a draught is drunk seated and the faster regeneration stays', () => {
    const world = restWorld();
    const a = spawnPlayer(world, 'char-a', {
      inventory: testInventory([['bag:0', 'item.test_draught', 3]]),
    });
    const health = world.sim.world.require(a, Health);
    // Lower HP directly: damage would stand the character up (ADR 0025 §8).
    world.sim.world.add(a, Health, { hp: health.maxHp - 20, maxHp: health.maxHp });
    sit(world, a);
    expect(run(world, cmd(INVENTORY_COMMANDS.use, a, { instanceId: 'inst-1' }))).toEqual({
      ok: true,
    });
    world.sim.step();
    expect(world.sim.world.require(a, Health).hp).toBe(health.maxHp);
    expect(eventsOf(world.log, 'inventory.item_used')).toHaveLength(1);
    expect(isSitting(world.sim.world, a)).toBe(true);
    expect(standUps(world)).toEqual([]);
  });

  it('a pickup within reach keeps the character seated', () => {
    const world = restWorld();
    // M4.10: manual pickup (the automatic one would take the drops first).
    const a = spawnPlayer(world, 'char-a', { x: 59.5, z: 50, autoLoot: false });
    const [drop] = dropRabbit(world);
    world.sim.step();
    sit(world, a);
    expect(run(world, cmd(LOOT_COMMANDS.pickup, a, { lootId: drop }))).toEqual({ ok: true });
    world.sim.step();
    expect(world.sim.world.exists(drop ?? -1)).toBe(false);
    expect(isSitting(world.sim.world, a)).toBe(true);
    expect(standUps(world)).toEqual([]);
  });

  it('M4.9: a pickup that needs a walk is refused (held) and keeps the character seated', () => {
    const world = restWorld();
    const a = spawnPlayer(world, 'char-a', { x: 52, z: 50 });
    const [drop] = dropRabbit(world);
    world.sim.step();
    sit(world, a);
    const before = world.sim.world.require(a, Position);
    expect(run(world, cmd(LOOT_COMMANDS.pickup, a, { lootId: drop }))).toEqual({
      ok: false,
      reason: LOOT_ERRORS.held,
    });
    expect(run(world, cmd(LOOT_COMMANDS.pickupNearest, a, {}))).toEqual({
      ok: false,
      reason: LOOT_ERRORS.held,
    });
    expect(world.sim.world.has(a, LootApproach)).toBe(false);
    expect(world.sim.world.has(a, MovePath)).toBe(false);
    expect(isSitting(world.sim.world, a)).toBe(true);
    expect(standUps(world)).toEqual([]);
    expect(eventsOf(world.log, 'movement.started').filter((e) => e.entity === a)).toEqual([]);
    world.sim.step();
    expect(world.sim.world.require(a, Position)).toEqual(before);
    expect(world.sim.world.exists(drop ?? -1)).toBe(true);

    // Standing up first (command), then the same pickup walks there.
    expect(run(world, cmd(REST_COMMANDS.sit, a, { sit: false }))).toEqual({ ok: true });
    expect(run(world, cmd(LOOT_COMMANDS.pickup, a, { lootId: drop }))).toEqual({ ok: true });
    expect(world.sim.world.has(a, LootApproach)).toBe(true);
    expect(standUps(world)).toEqual([{ entity: a, sitting: false, reason: 'command' }]);
    world.sim.step();
    expect(world.sim.world.require(a, Position).x).toBeGreaterThan(before.x);
  });

  it('sitting down during a loot walk ends the walk silently (no out_of_range)', () => {
    const world = restWorld();
    const a = spawnPlayer(world, 'char-a', { x: 52, z: 50 });
    const [drop] = dropRabbit(world);
    world.sim.step();
    expect(run(world, cmd(LOOT_COMMANDS.pickup, a, { lootId: drop }))).toEqual({ ok: true });
    expect(world.sim.world.has(a, LootApproach)).toBe(true);
    sit(world, a);
    expect(world.sim.world.has(a, LootApproach)).toBe(false);
    const seated = world.sim.world.require(a, Position);
    for (let i = 0; i < 5; i++) world.sim.step();
    expect(eventsOf(world.log, 'loot.pickup_failed')).toEqual([]);
    expect(world.sim.world.exists(drop ?? -1)).toBe(true);
    expect(isSitting(world.sim.world, a)).toBe(true);
    expect(world.sim.world.require(a, Position)).toEqual(seated);
  });

  /**
   * Kills the rabbit next to the standing player (auto pickup on), moves one drop 6.5 m away (out
   * of reach and of the auto radius) and lets the automatic pickup claim a near drop; the commit is
   * delayed, so a manual pickup of the far drop is deferred behind it. Returns the far drop.
   */
  function deferFarPickup(world: M5World, a: EntityId): EntityId {
    const drops = dropRabbit(world);
    const far = [...drops].sort((x, y) => y - x)[0] as EntityId;
    world.sim.world.add(far, Position, { x: 66, z: 50, heading: 0 });
    world.sim.step();
    expect(eventsOf(world.log, 'loot.claimed')).toHaveLength(1);
    expect(run(world, cmd(LOOT_COMMANDS.pickup, a, { lootId: far }))).toEqual({ ok: true });
    expect(world.sim.world.has(a, LootDeferred)).toBe(true);
    return far;
  }

  it('M4.10: sitting down drops a pickup deferred behind an automatic claim (no held failure)', () => {
    const world = restWorld({ delayTicks: 3 });
    const a = spawnPlayer(world, 'char-a', { x: 59.5, z: 50 });
    const far = deferFarPickup(world, a);
    sit(world, a);
    expect(world.sim.world.has(a, LootDeferred)).toBe(false);
    const seated = world.sim.world.require(a, Position);
    for (let i = 0; i < 12; i++) world.sim.step();
    // The automatic claim committed; the far drop stayed, nothing failed, still seated.
    expect(eventsOf(world.log, 'inventory.committed').length).toBeGreaterThan(0);
    expect(eventsOf(world.log, 'loot.pickup_failed')).toEqual([]);
    expect(world.sim.world.exists(far)).toBe(true);
    expect(world.sim.world.has(a, LootApproach)).toBe(false);
    expect(isSitting(world.sim.world, a)).toBe(true);
    expect(standUps(world)).toEqual([]);
    expect(world.sim.world.require(a, Position)).toEqual(seated);
  });

  it('M4.10: an own move_to after a deferred pickup wins (no loot walk after the commit)', () => {
    const world = restWorld({ delayTicks: 3 });
    const a = spawnPlayer(world, 'char-a', { x: 59.5, z: 50 });
    const far = deferFarPickup(world, a);
    expect(run(world, cmd(MOVEMENT_COMMANDS.moveTo, a, { x: 55, z: 50 }))).toEqual({ ok: true });
    expect(world.sim.world.has(a, LootDeferred)).toBe(false);
    for (let i = 0; i < 12; i++) world.sim.step();
    expect(world.sim.world.has(a, LootApproach)).toBe(false);
    expect(world.sim.world.exists(far)).toBe(true);
    expect(world.sim.world.require(a, Position).x).toBeLessThan(59.5);
    expect(eventsOf(world.log, 'loot.pickup_failed')).toEqual([]);
  });
});
