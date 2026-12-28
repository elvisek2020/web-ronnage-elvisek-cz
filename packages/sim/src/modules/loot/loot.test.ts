/**
 * Scenario tests for `loot` (docs/milestones/M5.md §4.3, §12.1): "given seed 42, an open test zone
 * with passive test mobs and deterministic drop tables, when players kill mobs and pick drops up
 * (the fake InventoryService commits or refuses), then these drops, rights, approaches, claims and
 * removals follow". Never the real game content; the manual clock drives every timer.
 */
import { describe, expect, it } from 'vitest';
import { createRng, type Command, type CommandResult, type EntityId } from '../../core';
import { contextOf, createTestMap, runTicks } from '../../testing';
import {
  CHANCE_TABLE,
  eventsOf,
  M5_ZONE_ID,
  m5Mob,
  m5World,
  RICH_TABLE,
  spawnPlayer,
  testInventory,
  type M5ContentOptions,
  type M5World,
} from '../../testing/inventory-fixture';
import { COMBAT_COMMANDS } from '../combat';
import { inventorySnapshotOf, isInventoryBusy } from '../inventory';
import { MovePath, MOVEMENT_COMMANDS } from '../movement';
import { PRESENCE_COMMANDS } from '../presence';
import { InZone, isWalkable, navGridFor, Position } from '../spatial';
import { Mob } from '../spawn';
import { applyDamage, healFull, Health } from '../vitals';
import { LOOT_SEED_STREAM, lootRollSeed, lootSeed, rollDropTable } from './drops';
import {
  DamageTally,
  Loot,
  LOOT_COMMANDS,
  LootApproach,
  lootCount,
  lootOf,
  mayPickUp,
} from './index';

/**
 * M4.10: these M5 scenarios exercise the MANUAL pickup, so their players switch the automatic
 * pickup off (`AutoLoot {on: false}`, as after `loot.set_auto`); `auto-pickup.test.ts` covers it.
 */
const spawnManual = (
  world: M5World,
  characterId: string,
  options: Parameters<typeof spawnPlayer>[2] = {},
): EntityId => spawnPlayer(world, characterId, { ...options, autoLoot: false });

const RABBIT = m5Mob('mob.test_rabbit', RICH_TABLE.id);
const HARE = m5Mob('mob.test_hare', RICH_TABLE.id);
const STONE = m5Mob('mob.test_stone', undefined);
const DICE = m5Mob('mob.test_dice', CHANCE_TABLE.id, { hp: 400 });

/** Rabbit at (60, 50), hare at (80, 50), stone at (100, 50). */
function lootWorld(options: M5ContentOptions & { seed?: number; delayTicks?: number } = {}) {
  return m5World({
    mobs: [RABBIT, HARE, STONE, DICE],
    spawns: [
      { mob: RABBIT.id, count: 1, center: { x: 60, z: 50 }, radius: 0 },
      { mob: HARE.id, count: 1, center: { x: 80, z: 50 }, radius: 0 },
      { mob: STONE.id, count: 1, center: { x: 100, z: 50 }, radius: 0 },
      { mob: DICE.id, count: 1, center: { x: 120, z: 50 }, radius: 0 },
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

/** Kills a mob with one hit of `source` (between steps). */
function kill(world: M5World, mob: EntityId, source: EntityId | null): void {
  applyDamage(contextOf(world.sim), mob, 10_000, source);
}

function run(world: M5World, command: Command): CommandResult {
  world.sim.enqueue(command);
  const outcome = world.sim.step().commands.find((c) => c.command === command);
  if (!outcome) throw new Error('not dispatched');
  return outcome.result;
}

const pickup = (actor: EntityId | null, lootId: unknown, seq?: number): Command => ({
  type: LOOT_COMMANDS.pickup,
  actor,
  payload: seq === undefined ? { lootId } : { lootId, seq },
});

const nearest = (actor: EntityId | null): Command => ({
  type: LOOT_COMMANDS.pickupNearest,
  actor,
  payload: {},
});

const drops = (world: M5World): readonly EntityId[] => world.sim.world.query(Loot);

const holdings = (world: M5World, entity: EntityId) => {
  const snapshot = inventorySnapshotOf(world.sim.world, entity);
  return {
    currency: snapshot?.currency ?? 0,
    items: Object.fromEntries((snapshot?.items ?? []).map((i) => [i.itemId, i.qty])),
  };
};

describe('lootSeed and drop rolls', () => {
  it('mixes seed, tick and mob with the documented formula', () => {
    expect(lootSeed(42, 0, 0)).toBe(42);
    expect(lootSeed(42, 7, 3)).toBe(
      ((42 >>> 0) ^ Math.imul(7, 0x9e3779b1) ^ Math.imul(3, 0x85ebca6b)) >>> 0,
    );
    expect(lootSeed(-1, 1, 1)).toBeGreaterThanOrEqual(0);
  });

  it('seeds the rolls from the host keyed seeds when injected, else from the sim seed', () => {
    const world = lootWorld();
    const ctx = contextOf(world.sim);
    expect(lootRollSeed(ctx, 7, 3)).toBe(lootSeed(ctx.rng.seed, 7, 3));
    const calls: [string, number, number][] = [];
    const keyed = {
      ...ctx,
      keyedSeeds: {
        seed(stream: string, a: number, b: number) {
          calls.push([stream, a, b]);
          return -2; // a host returning a signed value still yields a uint32
        },
      },
    };
    expect(lootRollSeed(keyed, 7, 3)).toBe(0xffff_fffe);
    expect(calls).toEqual([[LOOT_SEED_STREAM, 7, 3]]);
  });

  it('rolls a fixed table exactly for seed 42 (money first, then the groups in order)', () => {
    const roll = (tick: number, mob: number) =>
      rollDropTable(CHANCE_TABLE, 'currency.test_coin', createRng(lootSeed(42, tick, mob)));
    const rolls = Array.from({ length: 6 }, (_, i) => roll(10 + i, 4));
    expect(rolls).toEqual([
      [{ itemId: 'item.test_draught', qty: 2 }],
      [],
      [{ itemId: 'currency.test_coin', qty: 1 }],
      [
        { itemId: 'currency.test_coin', qty: 9 },
        { itemId: 'item.test_fur', qty: 3 },
      ],
      [
        { itemId: 'currency.test_coin', qty: 8 },
        { itemId: 'item.test_fur', qty: 3 },
      ],
      [
        { itemId: 'currency.test_coin', qty: 5 },
        { itemId: 'item.test_fur', qty: 1 },
      ],
    ]);
    // Deterministic: the same inputs give the same drops.
    expect(roll(12, 4)).toEqual(rolls[2]);
    // Every chance 1, min = max: exactly money, fur, sword.
    expect(rollDropTable(RICH_TABLE, 'currency.test_coin', createRng(1))).toEqual([
      { itemId: 'currency.test_coin', qty: 5 },
      { itemId: 'item.test_fur', qty: 2 },
      { itemId: 'item.test_sword', qty: 1 },
    ]);
  });
});

describe('drops of a killed mob', () => {
  it('puts every rolled drop next to the corpse, owned and protected by the killer', () => {
    const world = lootWorld();
    const a = spawnManual(world, 'char-a', { x: 59.5, z: 50 });
    const rabbit = mobOf(world, RABBIT.id);
    kill(world, rabbit, a);
    const now = world.sim.clock.nowMs;
    const dropped = eventsOf(world.log, 'loot.dropped');
    expect(dropped.map((d) => [d.itemId, d.qty, d.ownerEntity, d.mob])).toEqual([
      ['currency.test_coin', 5, a, rabbit],
      ['item.test_fur', 2, a, rabbit],
      ['item.test_sword', 1, a, rabbit],
    ]);
    const grid = navGridFor(world.sim.content, M5_ZONE_ID);
    for (const drop of dropped) {
      expect(Math.hypot(drop.x - 60, drop.z - 50)).toBeLessThanOrEqual(0.9 + 1e-9);
      expect(isWalkable(grid, drop.x, drop.z)).toBe(true);
      expect(world.sim.world.require(drop.entity, InZone).zoneId).toBe(M5_ZONE_ID);
      expect(lootOf(world.sim.world, drop.entity)).toEqual({
        itemId: drop.itemId,
        qty: drop.qty,
        ownerCharacterId: 'char-a',
        ownerEntity: a,
        protectUntilMs: now + 30_000,
        protectionEnded: false,
        despawnAtMs: now + 120_000,
        mobTemplateId: RABBIT.id,
        claimMutationId: null,
        claimAuto: false,
        expiryWarned: false,
        droppedTick: world.sim.clock.tick,
      });
    }
    // Distinct spiral positions.
    expect(new Set(dropped.map((d) => `${d.x}:${d.z}`)).size).toBe(3);
    expect(world.sim.world.has(rabbit, DamageTally)).toBe(false);
  });

  it('drops nothing for a mob without a drop table', () => {
    const world = lootWorld();
    const a = spawnManual(world, 'char-a');
    kill(world, mobOf(world, STONE.id), a);
    expect(eventsOf(world.log, 'loot.dropped')).toEqual([]);
    expect(lootCount(world.sim.world)).toBe(0);
  });

  it('a kill without any player has no owner: anybody may pick it up at once', () => {
    const world = lootWorld();
    kill(world, mobOf(world, RABBIT.id), null);
    const [first] = drops(world);
    const loot = lootOf(world.sim.world, first ?? 0);
    expect(loot).toMatchObject({
      ownerCharacterId: null,
      ownerEntity: null,
      protectionEnded: true,
    });
    expect(loot && mayPickUp(loot, 'anybody', world.sim.clock.nowMs)).toBe(true);
  });

  it('the top damage dealer owns the drops; ties go to whoever reached the total first', () => {
    const world = lootWorld();
    const a = spawnManual(world, 'char-a');
    const b = spawnManual(world, 'char-b');
    const ctx = contextOf(world.sim);
    const rabbit = mobOf(world, RABBIT.id);
    applyDamage(ctx, rabbit, 5, a);
    world.sim.step();
    applyDamage(ctx, rabbit, 6, b);
    world.sim.step();
    // a kills: the killing blow counts only the 9 HP left (no overkill), a 14 > b 6.
    applyDamage(ctx, rabbit, 100, a);
    expect(world.sim.world.get(rabbit, DamageTally)).toBeUndefined();
    expect(eventsOf(world.log, 'loot.dropped')[0]?.ownerEntity).toBe(a);

    const hare = mobOf(world, HARE.id);
    applyDamage(ctx, hare, 10, a);
    world.sim.step();
    applyDamage(ctx, hare, 10, b); // tie 10:10, a reached it first
    expect(eventsOf(world.log, 'loot.dropped').at(-1)?.ownerEntity).toBe(a);
  });

  it('the most damage wins over the killing blow (overkill does not count)', () => {
    const world = lootWorld();
    const a = spawnManual(world, 'char-a');
    const b = spawnManual(world, 'char-b');
    const ctx = contextOf(world.sim);
    const rabbit = mobOf(world, RABBIT.id);
    applyDamage(ctx, rabbit, 15, b);
    world.sim.step();
    applyDamage(ctx, rabbit, 100, a);
    const owners = eventsOf(world.log, 'loot.dropped').map((d) => d.ownerEntity);
    expect(owners).toEqual([b, b, b]);
  });

  it('forgets the tally when the mob healed up and left combat', () => {
    const world = lootWorld();
    const a = spawnManual(world, 'char-a');
    const rabbit = mobOf(world, RABBIT.id);
    applyDamage(contextOf(world.sim), rabbit, 1, a);
    world.sim.step();
    expect(world.sim.world.has(rabbit, DamageTally)).toBe(true);
    runTicks(world.sim, 100); // out_of_combat 8 s, then 10 %/s regen
    expect(world.sim.world.require(rabbit, Health).hp).toBe(20);
    expect(world.sim.world.has(rabbit, DamageTally)).toBe(false);
    kill(world, rabbit, null);
    expect(eventsOf(world.log, 'loot.dropped')[0]?.ownerEntity).toBeNull();
  });

  it('a wounded mob keeps the loot rights of the damage it has not healed yet (M4.13)', () => {
    const world = lootWorld();
    const a = spawnManual(world, 'char-a');
    const b = spawnManual(world, 'char-b');
    const ctx = contextOf(world.sim);
    const dice = mobOf(world, DICE.id);
    applyDamage(ctx, dice, 300, a);
    runTicks(world.sim, 95); // 8 s quiet, then about 1.5 s of regeneration: far from full
    const { hp } = world.sim.world.require(dice, Health);
    expect(hp).toBeGreaterThan(100);
    expect(hp).toBeLessThan(300);
    applyDamage(ctx, dice, 10, b);
    const claims = world.sim.world.require(dice, DamageTally).byCharacter;
    expect(claims['char-a']?.damage).toBeCloseTo(DICE.stats.hp - hp, 6);
    expect(claims['char-b']?.damage).toBe(10);
  });

  it('who wounded a mob and left does not own the drop of the player who killed it (M4.13)', () => {
    const world = lootWorld();
    const a = spawnManual(world, 'char-a');
    const b = spawnManual(world, 'char-b');
    const ctx = contextOf(world.sim);
    const rabbit = mobOf(world, RABBIT.id);
    applyDamage(ctx, rabbit, 16, a); // 4 of 20 HP left
    let hp = 4;
    for (let i = 0; i < 200 && hp < 13; i++) {
      world.sim.step();
      hp = world.sim.world.require(rabbit, Health).hp;
    }
    expect(hp).toBeGreaterThanOrEqual(13);
    expect(hp).toBeLessThan(20);
    applyDamage(ctx, rabbit, hp, b); // less than the 16 of A, but more than what is left of it
    expect(eventsOf(world.log, 'loot.dropped')[0]?.ownerEntity).toBe(b);
  });

  it('a mob healed to full in the middle of a fight has no old claims left (M4.13)', () => {
    const world = lootWorld();
    const a = spawnManual(world, 'char-a');
    const b = spawnManual(world, 'char-b');
    const ctx = contextOf(world.sim);
    const rabbit = mobOf(world, RABBIT.id);
    applyDamage(ctx, rabbit, 15, a);
    healFull(ctx, rabbit);
    applyDamage(ctx, rabbit, 4, b); // the same tick
    expect(Object.keys(world.sim.world.require(rabbit, DamageTally).byCharacter)).toEqual([
      'char-b',
    ]);
  });

  it('a player who joined a fight of a bot gets the drop, whatever their shares (M4.19)', () => {
    const world = lootWorld();
    const bot = spawnManual(world, 'char-bot', { bot: true });
    const player = spawnManual(world, 'char-a');
    const ctx = contextOf(world.sim);
    const rabbit = mobOf(world, RABBIT.id);
    applyDamage(ctx, rabbit, 12, bot);
    applyDamage(ctx, rabbit, 1, player);
    // It gave way and even left the game before the end.
    run(world, {
      type: PRESENCE_COMMANDS.despawn,
      actor: null,
      payload: { characterId: 'char-bot', reason: 'leave' },
    });
    expect(world.sim.world.exists(bot)).toBe(false);
    kill(world, rabbit, player);
    expect(eventsOf(world.log, 'loot.dropped')[0]?.ownerEntity).toBe(player);
  });

  it('a kill by bots only belongs to the one who did most of it (M4.19)', () => {
    const world = lootWorld();
    const first = spawnManual(world, 'char-bot-a', { bot: true });
    const second = spawnManual(world, 'char-bot-b', { bot: true });
    const ctx = contextOf(world.sim);
    const rabbit = mobOf(world, RABBIT.id);
    applyDamage(ctx, rabbit, 5, first);
    kill(world, rabbit, second);
    expect(eventsOf(world.log, 'loot.dropped')[0]?.ownerEntity).toBe(second);
  });

  it('evicts the oldest unclaimed drops above max_ground_items', () => {
    const world = lootWorld({ loot: { max_ground_items: 4 } });
    const a = spawnManual(world, 'char-a');
    kill(world, mobOf(world, RABBIT.id), a);
    world.sim.step();
    kill(world, mobOf(world, HARE.id), a);
    const removed = eventsOf(world.log, 'loot.removed');
    const dropped = eventsOf(world.log, 'loot.dropped');
    expect(removed).toEqual([
      { entity: dropped[0]?.entity, reason: 'evicted' },
      { entity: dropped[1]?.entity, reason: 'evicted' },
    ]);
    expect(lootCount(world.sim.world)).toBe(4);
  });

  it('drop rolls never change combat outcomes (own random stream)', () => {
    const fight = (withTable: boolean) => {
      const rabbit = m5Mob('mob.test_rabbit', withTable ? RICH_TABLE.id : undefined, { hp: 60 });
      const hare = m5Mob('mob.test_hare', withTable ? RICH_TABLE.id : undefined, { hp: 60 });
      const world = m5World({
        mobs: [rabbit, hare],
        spawns: [
          { mob: rabbit.id, count: 1, center: { x: 52, z: 50 }, radius: 0 },
          { mob: hare.id, count: 1, center: { x: 50, z: 52 }, radius: 0 },
        ],
      });
      const a = spawnManual(world, 'char-a');
      for (const template of [rabbit.id, hare.id]) {
        const target = mobOf(world, template);
        world.sim.enqueue({
          type: COMBAT_COMMANDS.attack,
          actor: a,
          payload: { entityId: target, seq: 1 },
        });
        for (let i = 0; i < 400 && world.sim.world.require(target, Health).hp > 0; i++) {
          world.sim.step();
        }
      }
      return {
        swings: eventsOf(world.log, 'combat.attack_resolved'),
        drops: eventsOf(world.log, 'loot.dropped').length,
      };
    };
    const plain = fight(false);
    const looted = fight(true);
    expect(plain.drops).toBe(0);
    expect(looted.drops).toBe(6);
    expect(looted.swings.length).toBeGreaterThan(4);
    expect(looted.swings).toEqual(plain.swings);
  });
});

describe('loot.kill_shares (M6)', () => {
  const shares = (world: M5World) => eventsOf(world.log, 'loot.kill_shares');

  it('tells who did how much, by character id, before the drops', () => {
    const world = lootWorld();
    // Joined in the other order than their ids sort.
    const b = spawnManual(world, 'char-b', { x: 59, z: 50 });
    const a = spawnManual(world, 'char-a', { x: 59, z: 51 });
    const dice = mobOf(world, DICE.id);
    const ctx = contextOf(world.sim);
    applyDamage(ctx, dice, 36, a);
    applyDamage(ctx, dice, 10_000, b); // counts for the 364 HP that were left
    expect(shares(world)).toEqual([
      {
        mob: dice,
        templateId: DICE.id,
        x: 120,
        z: 50,
        killer: b,
        shares: [
          { characterId: 'char-a', share: 0.09 },
          { characterId: 'char-b', share: 0.91 },
        ],
      },
    ]);
    const types = world.log.map((event) => event.type);
    const at = types.indexOf('loot.kill_shares');
    expect(at).toBeGreaterThan(types.indexOf('spawn.mob_killed'));
    expect(types.slice(0, at)).not.toContain('loot.dropped');
  });

  it('also for a mob without a drop table, and once', () => {
    const world = lootWorld();
    const a = spawnManual(world, 'char-a', { x: 99, z: 50 });
    const stone = mobOf(world, STONE.id);
    kill(world, stone, a);
    runTicks(world.sim, 60);
    expect(shares(world)).toMatchObject([
      { mob: stone, killer: a, shares: [{ characterId: 'char-a', share: 1 }] },
    ]);
  });

  it('has no shares without a tally', () => {
    const world = lootWorld();
    const a = spawnManual(world, 'char-a', { x: 59, z: 50 });
    const rabbit = mobOf(world, RABBIT.id);
    kill(world, rabbit, null);
    world.sim.bus.emit('spawn.mob_killed', {
      ...eventsOf(world.log, 'spawn.mob_killed')[0]!,
      killer: a,
    });
    expect(shares(world)).toMatchObject([
      { killer: null, shares: [] },
      { killer: a, shares: [] },
    ]);
  });
});

describe('pickup in range', () => {
  it('claims, then the commit hands the drop over and removes it', () => {
    const world = lootWorld();
    const a = spawnManual(world, 'char-a', { x: 59.5, z: 50 });
    kill(world, mobOf(world, RABBIT.id), a);
    const [coins, fur, sword] = drops(world) as [EntityId, EntityId, EntityId];
    expect(run(world, pickup(a, coins))).toEqual({ ok: true });
    expect(lootOf(world.sim.world, coins)?.claimMutationId).toBe(1);
    expect(eventsOf(world.log, 'loot.claimed')).toEqual([{ entity: coins, by: a, mutationId: 1 }]);
    world.sim.step();
    expect(world.sim.world.exists(coins)).toBe(false);
    expect(eventsOf(world.log, 'loot.picked_up')).toEqual([
      { entity: coins, by: a, characterId: 'char-a', itemId: 'currency.test_coin', qty: 5 },
    ]);
    expect(eventsOf(world.log, 'loot.removed')).toEqual([{ entity: coins, reason: 'picked_up' }]);
    run(world, pickup(a, fur));
    world.sim.step();
    run(world, pickup(a, sword));
    world.sim.step();
    expect(holdings(world, a)).toEqual({
      currency: 5,
      items: { 'item.test_fur': 2, 'item.test_sword': 1 },
    });
    expect(world.db.lootKeys()).toEqual([`run:${coins}`, `run:${fur}`, `run:${sword}`]);
    const mutations = eventsOf(world.log, 'inventory.mutation_requested').map((e) => e.mutation);
    expect(mutations[0]).toMatchObject({
      reason: 'loot',
      loot: { lootId: coins },
      gained: [{ itemId: 'currency.test_coin', qty: 5 }],
      ops: [{ op: 'currency', delta: 5 }],
    });
  });

  it('rejects in the documented order', () => {
    const world = lootWorld({ bagSlots: 1 });
    const a = spawnManual(world, 'char-a', { x: 59.5, z: 50 });
    const b = spawnManual(world, 'char-b', { x: 59.5, z: 50.5 });
    const full = spawnManual(world, 'char-full', {
      x: 59.5,
      z: 49.5,
      inventory: testInventory([['bag:0', 'item.test_cap']]),
    });
    const rabbit = mobOf(world, RABBIT.id);
    kill(world, rabbit, a);
    const [coins, fur] = drops(world) as [EntityId, EntityId, EntityId];
    expect(run(world, pickup(a, 0))).toEqual({ ok: false, reason: 'invalid_payload' });
    expect(run(world, pickup(a, 'x'))).toEqual({ ok: false, reason: 'invalid_payload' });
    expect(run(world, pickup(null, coins))).toEqual({ ok: false, reason: 'invalid_actor' });
    expect(run(world, pickup(rabbit, coins))).toEqual({ ok: false, reason: 'invalid_actor' });
    expect(run(world, pickup(a, 9999))).toEqual({ ok: false, reason: 'not_found' });
    expect(run(world, pickup(a, rabbit))).toEqual({ ok: false, reason: 'not_found' });
    expect(run(world, pickup(b, coins))).toEqual({ ok: false, reason: 'not_owner' });
    // claimed by a's pending pickup, then busy for a itself
    world.db.setDelayTicks(5);
    expect(run(world, pickup(a, coins))).toEqual({ ok: true });
    expect(run(world, pickup(a, coins))).toEqual({ ok: false, reason: 'claimed' });
    expect(run(world, pickup(a, fur))).toEqual({ ok: false, reason: 'busy' });
    runTicks(world.sim, 6);
    world.db.setDelayTicks(0);
    // inventory_full: the full bag cannot take furs, protection over → still full
    runTicks(world.sim, 300);
    expect(run(world, pickup(full, fur))).toEqual({ ok: false, reason: 'inventory_full' });
    // dead
    applyDamage(contextOf(world.sim), b, 10_000, null);
    expect(run(world, pickup(b, fur))).toEqual({ ok: false, reason: 'dead' });
  });

  it('two players picking the same drop in one tick: exactly one claims it', () => {
    const world = lootWorld();
    const a = spawnManual(world, 'char-a', { x: 59.5, z: 50 });
    const b = spawnManual(world, 'char-b', { x: 60.5, z: 50 });
    kill(world, mobOf(world, RABBIT.id), null); // no owner
    const [coins] = drops(world) as [EntityId];
    world.sim.enqueue(pickup(a, coins));
    world.sim.enqueue(pickup(b, coins));
    const results = world.sim.step().commands.map((c) => c.result);
    expect(results).toEqual([{ ok: true }, { ok: false, reason: 'claimed' }]);
    world.sim.step();
    expect(holdings(world, a).currency).toBe(5);
    expect(holdings(world, b).currency).toBe(0);
    expect(eventsOf(world.log, 'loot.picked_up')).toHaveLength(1);
    expect(world.db.lootKeys()).toEqual([`run:${coins}`]);
  });

  it('protection: only the owner until protect_s, then anybody', () => {
    const world = lootWorld();
    const a = spawnManual(world, 'char-a', { x: 59.5, z: 50 });
    const b = spawnManual(world, 'char-b', { x: 60.5, z: 50 });
    kill(world, mobOf(world, RABBIT.id), a);
    const [coins] = drops(world) as [EntityId];
    const protectUntil = lootOf(world.sim.world, coins)?.protectUntilMs ?? 0;
    runTicks(world.sim, 298);
    expect(world.sim.clock.nowMs).toBeLessThan(protectUntil);
    expect(run(world, pickup(b, coins))).toEqual({ ok: false, reason: 'not_owner' });
    expect(eventsOf(world.log, 'loot.unprotected')).toEqual([]);
    world.sim.step(); // reaches protectUntil
    expect(world.sim.clock.nowMs).toBe(protectUntil);
    expect(eventsOf(world.log, 'loot.unprotected').map((e) => e.entity)).toContain(coins);
    expect(lootOf(world.sim.world, coins)?.protectionEnded).toBe(true);
    expect(run(world, pickup(b, coins))).toEqual({ ok: true });
    world.sim.step();
    expect(holdings(world, b).currency).toBe(5);
  });

  it('a protected drop follows its owner character: null while away, the new entity on re-entry', () => {
    const world = lootWorld();
    const a = spawnManual(world, 'char-a', { x: 59.5, z: 50 });
    const b = spawnManual(world, 'char-b', { x: 60.5, z: 50 });
    kill(world, mobOf(world, RABBIT.id), a);
    expect(eventsOf(world.log, 'loot.dropped').every((d) => d.isProtected)).toBe(true);
    const [coins] = drops(world) as [EntityId];
    run(world, {
      type: PRESENCE_COMMANDS.despawn,
      actor: null,
      payload: { characterId: 'char-a', reason: 'leave' },
    });
    expect(lootOf(world.sim.world, coins)?.ownerEntity).toBeNull();
    expect(eventsOf(world.log, 'loot.owner_changed')).toContainEqual({
      entity: coins,
      ownerEntity: null,
    });
    // Still protected for the owner character: nobody else may take it.
    expect(run(world, pickup(b, coins))).toEqual({ ok: false, reason: 'not_owner' });
    const back = spawnManual(world, 'char-a', { x: 59.5, z: 50 });
    expect(back).not.toBe(a);
    expect(lootOf(world.sim.world, coins)?.ownerEntity).toBe(back);
    expect(eventsOf(world.log, 'loot.owner_changed')).toContainEqual({
      entity: coins,
      ownerEntity: back,
    });
    // Drops whose protection ended are not retargeted.
    runTicks(world.sim, 300);
    expect(lootOf(world.sim.world, coins)?.protectionEnded).toBe(true);
    const changes = eventsOf(world.log, 'loot.owner_changed').length;
    run(world, {
      type: PRESENCE_COMMANDS.despawn,
      actor: null,
      payload: { characterId: 'char-a', reason: 'leave' },
    });
    expect(eventsOf(world.log, 'loot.owner_changed')).toHaveLength(changes);
  });
});

describe('despawn', () => {
  it('removes unclaimed drops at despawn_s; a claimed drop waits for its commit', () => {
    const world = lootWorld();
    const a = spawnManual(world, 'char-a', { x: 59.5, z: 50 });
    kill(world, mobOf(world, RABBIT.id), a);
    const [coins, fur, sword] = drops(world) as [EntityId, EntityId, EntityId];
    runTicks(world.sim, 1198);
    world.db.setDelayTicks(10);
    expect(run(world, pickup(a, coins))).toEqual({ ok: true }); // tick 1200 = despawn time
    runTicks(world.sim, 2);
    expect(eventsOf(world.log, 'loot.removed')).toEqual([
      { entity: fur, reason: 'despawned' },
      { entity: sword, reason: 'despawned' },
    ]);
    expect(world.sim.world.exists(coins)).toBe(true);
    runTicks(world.sim, 10);
    expect(world.sim.world.exists(coins)).toBe(false);
    expect(eventsOf(world.log, 'loot.removed').at(-1)).toEqual({
      entity: coins,
      reason: 'picked_up',
    });
    expect(holdings(world, a).currency).toBe(5);
  });
});

describe('DB outcomes of a claim', () => {
  it('already_claimed removes the drop (evicted) and reports claimed', () => {
    const world = lootWorld();
    const a = spawnManual(world, 'char-a', { x: 59.5, z: 50 });
    kill(world, mobOf(world, RABBIT.id), a);
    const [coins] = drops(world) as [EntityId];
    world.db.failNext('already_claimed');
    run(world, pickup(a, coins));
    world.sim.step();
    expect(world.sim.world.exists(coins)).toBe(false);
    expect(eventsOf(world.log, 'loot.removed')).toEqual([{ entity: coins, reason: 'evicted' }]);
    expect(eventsOf(world.log, 'loot.pickup_failed')).toEqual([
      { entity: a, lootId: coins, reason: 'claimed' },
    ]);
    expect(holdings(world, a).currency).toBe(0);
  });

  it('any other failure releases the claim (failed) so the pickup can be retried', () => {
    const world = lootWorld();
    const a = spawnManual(world, 'char-a', { x: 59.5, z: 50 });
    kill(world, mobOf(world, RABBIT.id), a);
    const [coins] = drops(world) as [EntityId];
    world.db.failNext('db_error');
    run(world, pickup(a, coins));
    world.sim.step();
    expect(lootOf(world.sim.world, coins)?.claimMutationId).toBeNull();
    expect(eventsOf(world.log, 'loot.pickup_failed')).toEqual([
      { entity: a, lootId: coins, reason: 'failed' },
    ]);
    expect(run(world, pickup(a, coins))).toEqual({ ok: true });
    world.sim.step();
    expect(holdings(world, a).currency).toBe(5);
  });

  it('a commit after the picker left still removes the drop (the DB has it)', () => {
    const world = lootWorld({ delayTicks: 3 });
    const a = spawnManual(world, 'char-a', { x: 59.5, z: 50 });
    kill(world, mobOf(world, RABBIT.id), a);
    const [coins] = drops(world) as [EntityId];
    run(world, pickup(a, coins));
    run(world, {
      type: PRESENCE_COMMANDS.despawn,
      actor: null,
      payload: { characterId: 'char-a', reason: 'leave' },
    });
    runTicks(world.sim, 4);
    expect(world.sim.world.exists(coins)).toBe(false);
    expect(eventsOf(world.log, 'inventory.committed')).toMatchObject([{ applied: false }]);
    expect(eventsOf(world.log, 'loot.picked_up')).toMatchObject([{ entity: coins, by: a }]);
    expect(world.db.snapshotOf('char-a')?.currency).toBe(5);
  });
});

describe('approach', () => {
  it('walks to a farther drop and picks it up on arrival', () => {
    const world = lootWorld();
    const a = spawnManual(world, 'char-a', { x: 45, z: 50 });
    kill(world, mobOf(world, RABBIT.id), a);
    const [coins] = drops(world) as [EntityId];
    expect(run(world, pickup(a, coins, 7))).toEqual({ ok: true });
    expect(world.sim.world.get(a, LootApproach)).toEqual({ lootId: coins, seq: 7 });
    expect(world.sim.world.get(a, MovePath)).toMatchObject({ by: 'loot', seq: 7 });
    expect(eventsOf(world.log, 'movement.started').at(-1)).toMatchObject({ entity: a, seq: 7 });
    runTicks(world.sim, 40);
    expect(world.sim.world.has(a, LootApproach)).toBe(false);
    expect(world.sim.world.has(a, MovePath)).toBe(false);
    expect(holdings(world, a).currency).toBe(5);
    const position = world.sim.world.require(a, Position);
    expect(Math.hypot(position.x - 60, position.z - 50)).toBeLessThan(4);
  });

  it('out_of_range beyond approach_max_m; unreachable without a path', () => {
    const world = lootWorld();
    const far = spawnManual(world, 'char-far', { x: 20, z: 50 });
    kill(world, mobOf(world, RABBIT.id), null);
    const [coins] = drops(world) as [EntityId];
    expect(run(world, pickup(far, coins))).toEqual({ ok: false, reason: 'out_of_range' });

    // A walled pocket (cells 5..11 inside a ring of walls) on a 20 × 20 m test map.
    const rows = Array.from({ length: 40 }, (_, row) =>
      Array.from({ length: 40 }, (_, col) => {
        const ring = row >= 4 && row <= 12 && col >= 4 && col <= 12;
        const inside = row >= 5 && row <= 11 && col >= 5 && col <= 11;
        return ring && !inside ? '#' : '.';
      }).join(''),
    );
    const map = createTestMap('map.test_pocket', rows);
    const pocket = m5World({
      map,
      spawn: { x: 15, z: 15 },
      mobs: [RABBIT],
      spawns: [{ mob: RABBIT.id, count: 1, center: { x: 4.25, z: 4.25 }, radius: 0 }],
    });
    const outside = spawnManual(pocket, 'char-out', { x: 15, z: 15 });
    kill(pocket, mobOf(pocket, RABBIT.id), null);
    const [inPocket] = drops(pocket) as [EntityId];
    expect(run(pocket, pickup(outside, inPocket))).toEqual({ ok: false, reason: 'unreachable' });
  });

  it('own movement, stop, steering, an attack or death cancel the approach silently', () => {
    const cases: Array<[string, (world: M5World, a: EntityId) => void]> = [
      [
        'move_to',
        (w, a) =>
          w.sim.enqueue({
            type: MOVEMENT_COMMANDS.moveTo,
            actor: a,
            payload: { x: 40, z: 40, seq: 9 },
          }),
      ],
      ['stop', (w, a) => w.sim.enqueue({ type: MOVEMENT_COMMANDS.stop, actor: a, payload: {} })],
      [
        'steer',
        (w, a) =>
          w.sim.enqueue({
            type: MOVEMENT_COMMANDS.steer,
            actor: a,
            payload: { seq: 1, angle: 0 },
          }),
      ],
      [
        'attack',
        (w, a) =>
          w.sim.enqueue({
            type: COMBAT_COMMANDS.attack,
            actor: a,
            payload: { entityId: mobOf(w, HARE.id), seq: 2 },
          }),
      ],
      ['death', (w, a) => applyDamage(contextOf(w.sim), a, 10_000, null)],
    ];
    for (const [name, cancel] of cases) {
      const world = lootWorld();
      const a = spawnManual(world, 'char-a', { x: 45, z: 50 });
      kill(world, mobOf(world, RABBIT.id), a);
      const [coins] = drops(world) as [EntityId];
      expect(run(world, pickup(a, coins))).toEqual({ ok: true });
      cancel(world, a);
      runTicks(world.sim, 60);
      expect(world.sim.world.has(a, LootApproach), name).toBe(false);
      expect(eventsOf(world.log, 'loot.pickup_failed'), name).toEqual([]);
      expect(eventsOf(world.log, 'loot.claimed'), name).toEqual([]);
      expect(world.sim.world.exists(coins), name).toBe(true);
    }
  });

  it('arrival failures: the drop vanished (not_found) or the walk ended short (out_of_range)', () => {
    const world = lootWorld();
    const a = spawnManual(world, 'char-a', { x: 45, z: 50 });
    const b = spawnManual(world, 'char-b', { x: 59.5, z: 50 });
    kill(world, mobOf(world, RABBIT.id), null);
    const [coins, fur] = drops(world) as [EntityId, EntityId];
    expect(run(world, pickup(a, coins))).toEqual({ ok: true });
    expect(run(world, pickup(b, coins))).toEqual({ ok: true });
    runTicks(world.sim, 3);
    expect(eventsOf(world.log, 'loot.pickup_failed')).toEqual([
      { entity: a, lootId: coins, reason: 'not_found' },
    ]);
    expect(world.sim.world.has(a, MovePath)).toBe(false);

    expect(run(world, pickup(a, fur))).toEqual({ ok: true });
    world.sim.world.remove(a, MovePath); // the walk ends without arriving
    world.sim.step();
    expect(eventsOf(world.log, 'loot.pickup_failed').at(-1)).toEqual({
      entity: a,
      lootId: fur,
      reason: 'out_of_range',
    });
  });
});

describe('pickup_nearest', () => {
  it('takes the nearest drop it may take (walking there), nothing_nearby without any', () => {
    const world = lootWorld();
    const a = spawnManual(world, 'char-a', { x: 50, z: 50 });
    const b = spawnManual(world, 'char-b', { x: 61, z: 50 });
    expect(run(world, nearest(a))).toEqual({ ok: false, reason: 'nothing_nearby' });
    kill(world, mobOf(world, RABBIT.id), a);
    // b may not take a's drops
    expect(run(world, nearest(b))).toEqual({ ok: false, reason: 'nothing_nearby' });
    const order = drops(world)
      .map((e) => ({ e, p: world.sim.world.require(e, Position) }))
      .sort((x, y) => Math.hypot(x.p.x - 50, x.p.z - 50) - Math.hypot(y.p.x - 50, y.p.z - 50))
      .map((d) => d.e);
    expect(run(world, nearest(a))).toEqual({ ok: true });
    expect(world.sim.world.get(a, LootApproach)?.lootId).toBe(order[0]);
    runTicks(world.sim, 40);
    expect(world.sim.world.exists(order[0] ?? 0)).toBe(false);
    for (let i = 0; i < 2; i++) {
      expect(run(world, nearest(a))).toEqual({ ok: true });
      world.sim.step();
    }
    expect(holdings(world, a)).toEqual({
      currency: 5,
      items: { 'item.test_fur': 2, 'item.test_sword': 1 },
    });
    expect(run(world, nearest(a))).toEqual({ ok: false, reason: 'nothing_nearby' });
  });

  it('skips drops that do not fit; inventory_full when none fits; busy while pending', () => {
    const world = lootWorld({ bagSlots: 1, delayTicks: 3 });
    const a = spawnManual(world, 'char-a', {
      x: 59.5,
      z: 50,
      inventory: testInventory([['bag:0', 'item.test_cap']]),
    });
    kill(world, mobOf(world, RABBIT.id), a);
    // The coins fit (money needs no place), the fur and the sword do not.
    expect(run(world, nearest(a))).toEqual({ ok: true });
    expect(isInventoryBusy(world.sim.world, a)).toBe(true);
    expect(run(world, nearest(a))).toEqual({ ok: false, reason: 'busy' });
    runTicks(world.sim, 4);
    expect(holdings(world, a).currency).toBe(5);
    expect(run(world, nearest(a))).toEqual({ ok: false, reason: 'inventory_full' });
  });
});

describe('determinism', () => {
  it('two runs with the same seed produce the same reports', () => {
    const session = () => {
      const world = lootWorld();
      const a = spawnManual(world, 'char-a', { x: 118, z: 50 });
      const dice = mobOf(world, DICE.id);
      world.sim.enqueue({
        type: COMBAT_COMMANDS.attack,
        actor: a,
        payload: { entityId: dice, seq: 1 },
      });
      const reports = [];
      for (let i = 0; i < 600; i++) {
        if (i % 20 === 19) world.sim.enqueue(nearest(a));
        reports.push(world.sim.step());
      }
      return JSON.stringify(reports);
    };
    expect(session()).toBe(session());
  });
});
