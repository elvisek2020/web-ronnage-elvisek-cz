/**
 * M4.8 × M5 (docs/milestones/M5.md §15, ADR 0025 §8): item actions of a seated character. The
 * stand-up rules stay event driven: only a new own path, a WASD intent, an auto-attack start, a
 * swing at the character or damage stand it up. Managing the bag (equip, unequip, move, destroy)
 * and drinking a draught neither move nor fight, so they are allowed while seated and keep the
 * character seated; a pickup within reach also keeps it seated, a pickup that needs a walk stands
 * it up through the walk (`movement.started`, reason `action`), and sitting down during that walk
 * ends it silently (no `out_of_range` failure). Never the real game content.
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
import { INVENTORY_COMMANDS, inventorySnapshotOf } from '../inventory';
import { Loot, LOOT_COMMANDS, LootApproach } from '../loot';
import { Position } from '../spatial';
import { effectsModule } from '../effects';
import { skillsModule } from '../skills';
import { Mob, SPAWN_COMMANDS } from '../spawn';
import { applyDamage, CombatStats, Health, regenFactorOf } from '../vitals';
import { isSitting, REST_COMMANDS, restModule } from './index';

const RABBIT = m5Mob('mob.test_rabbit', RICH_TABLE.id);

/** The M5 world plus `rest` (and `effects` + `skills`, which `rest` depends on since M7); a rabbit with a rich drop table at (60, 50). */
function restWorld(): M5World {
  const sim = createTestSimulation({
    modules: [...M5_MODULES, effectsModule, skillsModule, restModule],
    seed: 42,
    content: m5Content({
      mobs: [RABBIT],
      spawns: [{ mob: RABBIT.id, count: 1, center: { x: 60, z: 50 }, radius: 0 }],
    }),
  });
  const db = autoCommitInventory(sim);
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
function dropRabbit(world: M5World): EntityId[] {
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
    const a = spawnPlayer(world, 'char-a', { x: 59.5, z: 50 });
    const [drop] = dropRabbit(world);
    world.sim.step();
    sit(world, a);
    expect(run(world, cmd(LOOT_COMMANDS.pickup, a, { lootId: drop }))).toEqual({ ok: true });
    world.sim.step();
    expect(world.sim.world.exists(drop ?? -1)).toBe(false);
    expect(isSitting(world.sim.world, a)).toBe(true);
    expect(standUps(world)).toEqual([]);
  });

  it('a pickup that needs a walk stands the character up (reason action)', () => {
    const world = restWorld();
    const a = spawnPlayer(world, 'char-a', { x: 52, z: 50 });
    const [drop] = dropRabbit(world);
    world.sim.step();
    sit(world, a);
    const before = world.sim.world.require(a, Position);
    expect(run(world, cmd(LOOT_COMMANDS.pickup, a, { lootId: drop }))).toEqual({ ok: true });
    expect(isSitting(world.sim.world, a)).toBe(false);
    expect(standUps(world)).toEqual([{ entity: a, sitting: false, reason: 'action' }]);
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
});
