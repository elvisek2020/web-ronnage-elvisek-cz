/**
 * M6.2 × M5/M4.10 (docs/modules/loot.md "Odběry"): waystone travel and a GM teleport during a
 * manual pickup. Both halt the character with a plain `movement.stopped`, so the approach walk and
 * a pickup deferred behind an automatic claim must end silently: no `loot.pickup_failed` and no own
 * walk that would break the travel channel. "Given seed 42, the world test zone with a coin mob at
 * (22, 20) and a second one at (32, 20) and a hero at the `home` stone, when the hero picks up the
 * far drop and then travels (or is teleported), then ...". Never the real game content.
 */
import { describe, expect, it } from 'vitest';
import type { Command, CommandResult, EmittedEvent, EntityId } from '../../core';
import {
  contextOf,
  createTestSimulation,
  createWorldTestContent,
  runTicks,
  spawnWorldPlayer,
  TEST_WORLD_RULES,
  WORLD_TEST_MODULES,
  WORLD_TEST_ZONE_ID,
} from '../../testing';
import { autoCommitInventory } from '../../testing/inventory';
import { COIN_TABLE, eventsOf, m5Mob } from '../../testing/inventory-fixture';
import { DISCOVERY_COMMANDS } from '../discovery';
import { GM_COMMANDS } from '../gm';
import { inventoryModule, isBackgroundPending } from '../inventory';
import { isMoving } from '../movement';
import { Position } from '../spatial';
import { Mob, SPAWN_COMMANDS } from '../spawn';
import { isTravelling, TRAVEL_COMMANDS } from '../travel';
import { applyDamage } from '../vitals';
import { AutoLoot, Loot, LOOT_COMMANDS, LootApproach, LootDeferred, lootModule } from './index';

const NEAR = m5Mob('mob.test_near', COIN_TABLE.id);
const FAR = m5Mob('mob.test_far', COIN_TABLE.id);
const CHANNEL_TICKS = TEST_WORLD_RULES.waystone_channel_s * 10;

/** The hero at the `home` stone knows `east`; `delayTicks` = duration of the fake DB commit. */
function travelLootWorld(options: { autoLoot: boolean; delayTicks?: number }) {
  const base = createWorldTestContent();
  const zone = base.zones[WORLD_TEST_ZONE_ID];
  if (!zone) throw new Error('no zone');
  const sim = createTestSimulation({
    modules: [...WORLD_TEST_MODULES, inventoryModule, lootModule],
    seed: 42,
    content: {
      ...base,
      mobs: { [NEAR.id]: NEAR, [FAR.id]: FAR },
      drop_tables: { [COIN_TABLE.id]: COIN_TABLE },
      zones: {
        [zone.id]: {
          ...zone,
          spawns: [
            { mob: NEAR.id, count: 1, center: { x: 22, z: 20 }, radius: 0 },
            { mob: FAR.id, count: 1, center: { x: 32, z: 20 }, radius: 0 },
          ],
        },
      },
    },
  });
  autoCommitInventory(sim, { delayTicks: options.delayTicks ?? 0 });
  const log: EmittedEvent[] = [];
  sim.bus.onAny((event) => log.push(event));
  const run = (command: Command): CommandResult => {
    sim.enqueue(command);
    const outcome = sim.step().commands.find((c) => c.command === command);
    if (!outcome) throw new Error('not dispatched');
    return outcome.result;
  };
  run({ type: SPAWN_COMMANDS.populate, actor: null, payload: { zoneId: zone.id } });
  const hero = spawnWorldPlayer(sim, 'char-a', { x: 21, z: 21 });
  if (!options.autoLoot) sim.world.add(hero, AutoLoot, { on: false });
  run({
    type: DISCOVERY_COMMANDS.restore,
    actor: null,
    payload: { entity: hero, waystones: ['east'], landmarks: [] },
  });
  /** Kills a mob without a killer (nobody owns the drop) and returns its coin pile. */
  const drop = (templateId: string): EntityId => {
    const before = new Set(sim.world.query(Loot));
    const mob = sim.world
      .query(Mob)
      .find((e) => sim.world.require(e, Mob).templateId === templateId);
    if (mob === undefined) throw new Error(`no ${templateId}`);
    applyDamage(contextOf(sim), mob, 10_000, null);
    const loot = sim.world.query(Loot).find((e) => !before.has(e));
    if (loot === undefined) throw new Error('no drop');
    return loot;
  };
  const pickup = (lootId: EntityId) =>
    run({ type: LOOT_COMMANDS.pickup, actor: hero, payload: { lootId } });
  const travel = () => run({ type: TRAVEL_COMMANDS.start, actor: hero, payload: { to: 'east' } });
  const teleport = () =>
    run({ type: GM_COMMANDS.teleport, actor: null, payload: { entity: hero, x: 100, z: 60 } });
  return { sim, log, hero, drop, pickup, travel, teleport };
}

type TravelLootWorld = ReturnType<typeof travelLootWorld>;

/** The hero walks to the far drop. */
function walking(): TravelLootWorld & { far: EntityId } {
  const world = travelLootWorld({ autoLoot: false });
  const far = world.drop(FAR.id);
  expect(world.pickup(far)).toEqual({ ok: true });
  expect(world.sim.world.has(world.hero, LootApproach)).toBe(true);
  return { ...world, far };
}

/** The far pickup waits behind the automatic claim of the near coin (its commit takes 1 s). */
function deferred(): TravelLootWorld & { far: EntityId } {
  const world = travelLootWorld({ autoLoot: true, delayTicks: 10 });
  world.drop(NEAR.id);
  const far = world.drop(FAR.id);
  world.sim.step();
  expect(isBackgroundPending(world.sim.world, world.hero)).toBe(true);
  expect(world.pickup(far)).toEqual({ ok: true });
  expect(world.sim.world.has(world.hero, LootDeferred)).toBe(true);
  return { ...world, far };
}

/** Neither pickup intent is left; the far drop was never claimed nor refused. */
function expectSilent({ sim, log, hero, far }: TravelLootWorld & { far: EntityId }): void {
  expect(sim.world.has(hero, LootApproach)).toBe(false);
  expect(sim.world.has(hero, LootDeferred)).toBe(false);
  expect(eventsOf(log, 'loot.pickup_failed')).toEqual([]);
  expect(eventsOf(log, 'loot.claimed').filter((e) => e.entity === far)).toEqual([]);
}

describe('waystone travel during a manual pickup (M6.2 × M5/M4.10)', () => {
  it('ends the loot walk silently and the channel arrives', () => {
    const world = walking();
    const { sim, log, hero } = world;
    expect(world.travel()).toEqual({ ok: true });
    expect(isTravelling(sim.world, hero)).toBe(true);
    expect(isMoving(sim.world, hero)).toBe(false);
    runTicks(sim, CHANNEL_TICKS);
    expectSilent(world);
    expect(eventsOf(log, 'travel.ended')).toMatchObject([{ entity: hero, reason: 'arrived' }]);
  });

  it('drops a deferred pickup: its commit does not start a walk that breaks the channel', () => {
    const world = deferred();
    const { sim, log, hero } = world;
    expect(world.travel()).toEqual({ ok: true });
    runTicks(sim, CHANNEL_TICKS);
    expect(eventsOf(log, 'loot.picked_up')).toHaveLength(1); // the automatic claim went through
    expectSilent(world);
    expect(eventsOf(log, 'travel.ended')).toMatchObject([{ entity: hero, reason: 'arrived' }]);
  });
});

describe('GM teleport during a manual pickup', () => {
  it('ends the loot walk silently', () => {
    const world = walking();
    expect(world.teleport()).toEqual({ ok: true });
    runTicks(world.sim, 5);
    expectSilent(world);
  });

  it('drops a deferred pickup: the character stays where it was put', () => {
    const world = deferred();
    expect(world.teleport()).toEqual({ ok: true });
    runTicks(world.sim, 20);
    expectSilent(world);
    expect(isMoving(world.sim.world, world.hero)).toBe(false);
    expect(world.sim.world.require(world.hero, Position)).toMatchObject({ x: 100, z: 60 });
  });
});
