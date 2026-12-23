/**
 * Scenario tests for `inventory` (docs/milestones/M5.md §4.4, §12.1): "given seed 42, an open test
 * zone, test classes and test items, when players equip, unequip, move, destroy, use or get items
 * granted and the fake InventoryService commits (or refuses), then the view, the stats and the
 * events follow". Never the real game content.
 */
import { ledgerTotals, snapshotTotals, totalsEqual } from '@ronnage/shared';
import { describe, expect, it } from 'vitest';
import type { Command, CommandResult, EntityId } from '../../core';
import { contextOf, runTicks } from '../../testing';
import {
  eventsOf,
  FIGHTER,
  m5World,
  MAGE,
  spawnPlayer,
  testInventory,
  type M5World,
} from '../../testing/inventory-fixture';
import { PRESENCE_COMMANDS } from '../presence';
import { statSheetOf } from '../progression';
import { applyDamage, CombatStats, Dead, GearBonus, Health, Mana } from '../vitals';
import {
  Inventory,
  INVENTORY_COMMANDS,
  inventorySnapshotOf,
  isInventoryBusy,
  pendingMutations,
  planGrant,
  planGrantOn,
  requestMutation,
  UseCooldown,
  useCooldownLeftMs,
} from './index';

/** Enqueues one command, steps once and returns its result. */
function run(world: M5World, command: Command): CommandResult {
  world.sim.enqueue(command);
  const report = world.sim.step();
  const outcome = report.commands.find((c) => c.command === command);
  if (!outcome) throw new Error(`command ${command.type} not dispatched`);
  return outcome.result;
}

const cmd = (type: string, actor: EntityId | null, payload: unknown): Command => ({
  type,
  actor,
  payload,
});

/** Request in one step, commit in the next (the fake service's default delay). */
function act(world: M5World, type: string, actor: EntityId | null, payload: unknown) {
  const result = run(world, cmd(type, actor, payload));
  if (result.ok) world.sim.step();
  return result;
}

const view = (world: M5World, entity: EntityId) => {
  const snapshot = inventorySnapshotOf(world.sim.world, entity);
  if (!snapshot) throw new Error('no inventory');
  return snapshot;
};

const slots = (world: M5World, entity: EntityId) =>
  Object.fromEntries(view(world, entity).items.map((i) => [i.slot, `${i.itemId}×${i.qty}`]));

describe('inventory load', () => {
  it('takes the spawn snapshot (sorted) and emits inventory.loaded', () => {
    const world = m5World();
    const inventory = testInventory(
      [
        ['equip:head', 'item.test_cap'],
        ['bag:10', 'item.test_fur', 4],
        ['bag:2', 'item.test_sword'],
      ],
      7,
      3,
    );
    const a = spawnPlayer(world, 'char-a', { inventory });
    expect(view(world, a)).toEqual({
      revision: 3,
      currency: 7,
      items: [
        { slot: 'bag:2', instanceId: 'inst-3', itemId: 'item.test_sword', qty: 1 },
        { slot: 'bag:10', instanceId: 'inst-2', itemId: 'item.test_fur', qty: 4 },
        { slot: 'equip:head', instanceId: 'inst-1', itemId: 'item.test_cap', qty: 1 },
      ],
    });
    expect(eventsOf(world.log, 'inventory.loaded')).toEqual([
      { entity: a, characterId: 'char-a', revision: 3 },
    ]);
  });

  it('is empty at revision 0 without a spawn snapshot', () => {
    const world = m5World();
    const a = spawnPlayer(world, 'char-a');
    expect(view(world, a)).toEqual({ revision: 0, currency: 0, items: [] });
    expect(isInventoryBusy(world.sim.world, a)).toBe(false);
  });

  it('derives the spawn stats with the equipped gear (vitals and progression)', () => {
    const world = m5World();
    const plain = spawnPlayer(world, 'char-plain');
    const geared = spawnPlayer(world, 'char-geared', {
      inventory: testInventory([
        ['equip:left_hand', 'item.test_shield'],
        ['bag:0', 'item.test_cap'],
      ]),
    });
    const w = world.sim.world;
    expect(w.require(geared, Health).maxHp).toBe(w.require(plain, Health).maxHp + 20);
    expect(w.require(geared, CombatStats).pdef).toBe(w.require(plain, CombatStats).pdef + 4);
    expect(statSheetOf(w, geared)?.stats.pdef).toBe((statSheetOf(w, plain)?.stats.pdef ?? 0) + 4);
    expect(w.require(geared, GearBonus)).toEqual({
      patk: 0,
      pdef: 4,
      matk: 0,
      mdef: 0,
      atkSpeedPct: 0,
      maxHp: 20,
      maxMp: 0,
    });
  });
});

describe('planGrant', () => {
  it('plans on a draft too: room that planned removals make (M6)', () => {
    const world = m5World({ bagSlots: 1 });
    const a = spawnPlayer(world, 'char-a', {
      inventory: testInventory([['bag:0', 'item.test_sword']]),
    });
    const grant = [{ itemId: 'item.test_cap', qty: 1 }];
    const live = world.sim.world.require(a, Inventory);
    expect(planGrantOn(world.sim.content, live, grant)).toBeNull();
    expect(planGrantOn(world.sim.content, { items: {}, currency: 0 }, grant)).toEqual([
      { op: 'create', itemId: 'item.test_cap', qty: 1, slot: 'bag:0' },
    ]);
    expect(Object.keys(live.items)).toEqual(['bag:0']);
  });

  it('fills same-item stacks below max_stack first, then free places ascending', () => {
    const world = m5World({ maxStack: 10 });
    const a = spawnPlayer(world, 'char-a', {
      inventory: testInventory([
        ['bag:0', 'item.test_fur', 8],
        ['bag:1', 'item.test_sword'],
        ['bag:3', 'item.test_fur', 10],
      ]),
    });
    const ctx = contextOf(world.sim);
    expect(planGrant(ctx, a, [{ itemId: 'item.test_fur', qty: 15 }])).toEqual([
      { op: 'add', instanceId: 'inst-1', qty: 2 },
      { op: 'create', itemId: 'item.test_fur', qty: 10, slot: 'bag:2' },
      { op: 'create', itemId: 'item.test_fur', qty: 3, slot: 'bag:4' },
    ]);
    expect(
      planGrant(ctx, a, [
        { itemId: 'item.test_cap', qty: 2 },
        { itemId: 'currency.test_coin', qty: 4 },
        { itemId: 'currency.test_coin', qty: 1 },
      ]),
    ).toEqual([
      { op: 'create', itemId: 'item.test_cap', qty: 1, slot: 'bag:2' },
      { op: 'create', itemId: 'item.test_cap', qty: 1, slot: 'bag:4' },
      { op: 'currency', delta: 5 },
    ]);
  });

  it('is null when it does not fit completely, for unknown items and without inventory', () => {
    const world = m5World({ bagSlots: 2 });
    const a = spawnPlayer(world, 'char-a', {
      inventory: testInventory([['bag:0', 'item.test_sword']]),
    });
    const ctx = contextOf(world.sim);
    expect(planGrant(ctx, a, [{ itemId: 'item.test_cap', qty: 2 }])).toBeNull();
    expect(planGrant(ctx, a, [{ itemId: 'item.test_cap', qty: 1 }])).toHaveLength(1);
    expect(planGrant(ctx, a, [{ itemId: 'item.nope', qty: 1 }])).toBeNull();
    expect(planGrant(ctx, a, [])).toBeNull();
    expect(planGrant(ctx, 999, [{ itemId: 'item.test_cap', qty: 1 }])).toBeNull();
  });
});

describe('requestMutation and commit', () => {
  it('plans without changing the view; the commit applies it with the service ids', () => {
    const world = m5World();
    const a = spawnPlayer(world, 'char-a');
    const ctx = contextOf(world.sim);
    const ops = planGrant(ctx, a, [{ itemId: 'item.test_fur', qty: 3 }]) ?? [];
    expect(requestMutation(ctx, a, { reason: 'gm_grant', ops })).toEqual({
      ok: true,
      mutationId: 1,
    });
    expect(requestMutation(ctx, a, { reason: 'gm_grant', ops })).toEqual({
      ok: false,
      reason: 'busy',
    });
    expect(requestMutation(ctx, 999, { reason: 'gm_grant', ops })).toEqual({
      ok: false,
      reason: 'invalid_actor',
    });
    expect(view(world, a).items).toEqual([]);
    expect(pendingMutations(world.sim.world).map((m) => m.mutationId)).toEqual([1]);
    world.sim.step();
    expect(view(world, a)).toEqual({
      revision: 1,
      currency: 0,
      items: [
        {
          slot: 'bag:0',
          instanceId: '00000000-0000-4000-8000-000000000001',
          itemId: 'item.test_fur',
          qty: 3,
        },
      ],
    });
    expect(pendingMutations(world.sim.world)).toEqual([]);
    expect(eventsOf(world.log, 'inventory.committed')).toMatchObject([
      { entity: a, applied: true, revision: 1, changed: ['bag:0'], currency: 0 },
    ]);
  });

  it('ignores an unknown or repeated commit (unknown_mutation)', () => {
    const world = m5World();
    const result = run(
      world,
      cmd(INVENTORY_COMMANDS.commit, null, { mutationId: 42, ok: true, revision: 1, created: [] }),
    );
    expect(result).toEqual({ ok: false, reason: 'unknown_mutation' });
    expect(eventsOf(world.log, 'inventory.committed')).toEqual([]);
  });

  it('refuses system commands with an actor and malformed payloads', () => {
    const world = m5World();
    const a = spawnPlayer(world, 'char-a');
    const payload = { mutationId: 1, ok: false, reason: 'db_error' };
    expect(run(world, cmd(INVENTORY_COMMANDS.commit, a, payload))).toEqual({
      ok: false,
      reason: 'forbidden',
    });
    expect(run(world, cmd(INVENTORY_COMMANDS.commit, null, { mutationId: 1, ok: 'x' }))).toEqual({
      ok: false,
      reason: 'invalid_payload',
    });
    expect(
      run(world, cmd(INVENTORY_COMMANDS.grant, a, { entity: a, itemId: 'item.test_fur', qty: 1 })),
    ).toEqual({ ok: false, reason: 'forbidden' });
  });

  it('does not apply a commit whose revision no longer matches the view', () => {
    const world = m5World();
    const a = spawnPlayer(world, 'char-a');
    const ctx = contextOf(world.sim);
    world.db.detach();
    const ops = planGrant(ctx, a, [{ itemId: 'item.test_fur', qty: 1 }]) ?? [];
    requestMutation(ctx, a, { reason: 'gm_grant', ops });
    const current = world.sim.world.require(a, Inventory);
    world.sim.world.add(a, Inventory, { ...current, revision: 5 });
    const result = run(
      world,
      cmd(INVENTORY_COMMANDS.commit, null, {
        mutationId: 1,
        ok: true,
        revision: 1,
        created: [{ opIndex: 0, instanceId: 'x-1' }],
      }),
    );
    expect(result).toEqual({ ok: true });
    expect(view(world, a).items).toEqual([]);
    expect(eventsOf(world.log, 'inventory.committed')).toMatchObject([
      { applied: false, changed: [], revision: 1 },
    ]);
    expect(isInventoryBusy(world.sim.world, a)).toBe(false);
  });

  it('a commit after the player left fires committed {applied: false} and clears the pending record', () => {
    const world = m5World({ commit: { delayTicks: 3 } });
    const a = spawnPlayer(world, 'char-a');
    const ctx = contextOf(world.sim);
    const ops = planGrant(ctx, a, [{ itemId: 'item.test_fur', qty: 1 }]) ?? [];
    requestMutation(ctx, a, { reason: 'gm_grant', ops });
    expect(
      run(world, cmd(PRESENCE_COMMANDS.despawn, null, { characterId: 'char-a', reason: 'leave' })),
    ).toEqual({ ok: true });
    expect(pendingMutations(world.sim.world)).toHaveLength(1);
    runTicks(world.sim, 4);
    expect(pendingMutations(world.sim.world)).toEqual([]);
    expect(eventsOf(world.log, 'inventory.committed')).toMatchObject([
      { entity: a, applied: false },
    ]);
    // The DB kept it: a relog with the DB snapshot shows the item.
    const again = spawnPlayer(world, 'char-a', { inventory: world.db.snapshotOf('char-a') });
    expect(slots(world, again)).toEqual({ 'bag:0': 'item.test_fur×1' });
  });
});

describe('equip', () => {
  const kit = () =>
    testInventory([
      ['bag:0', 'item.test_sword'],
      ['bag:1', 'item.test_draught', 3],
      ['bag:2', 'item.test_staff'],
      ['bag:3', 'item.test_blade'],
      ['bag:4', 'item.test_cap'],
      ['bag:5', 'item.test_cap'],
    ]);

  it('moves a bag item onto its paper-doll slot on commit and refreshes the stats', () => {
    const world = m5World();
    const a = spawnPlayer(world, 'char-a', { inventory: kit() });
    const w = world.sim.world;
    const patk = w.require(a, CombatStats).patk;
    const result = run(world, cmd(INVENTORY_COMMANDS.equip, a, { instanceId: 'inst-1' }));
    expect(result).toEqual({ ok: true });
    // No optimistic state: still in the bag until the commit.
    expect(slots(world, a)['bag:0']).toBe('item.test_sword×1');
    expect(eventsOf(world.log, 'inventory.mutation_requested')).toMatchObject([
      {
        mutation: {
          reason: 'equip',
          expectedRevision: 1,
          ops: [{ op: 'move', instanceId: 'inst-1', from: 'bag:0', to: 'equip:right_hand' }],
        },
      },
    ]);
    world.log.length = 0;
    world.sim.step();
    expect(slots(world, a)['equip:right_hand']).toBe('item.test_sword×1');
    expect(slots(world, a)['bag:0']).toBeUndefined();
    expect(w.require(a, CombatStats).patk).toBe(patk + 5);
    expect(statSheetOf(w, a)?.stats.patk).toBe(patk + 5);
    expect(world.log.map((e) => e.type)).toEqual([
      'inventory.equipment_changed',
      'progression.stats_changed',
      'inventory.committed',
    ]);
    expect(eventsOf(world.log, 'inventory.equipment_changed')).toEqual([
      { entity: a, slot: 'right_hand', itemId: 'item.test_sword' },
    ]);
    expect(eventsOf(world.log, 'inventory.committed')[0]?.changed).toEqual([
      'bag:0',
      'equip:right_hand',
    ]);
  });

  it('swaps with the item already worn', () => {
    const world = m5World();
    const a = spawnPlayer(world, 'char-a', { inventory: kit() });
    act(world, INVENTORY_COMMANDS.equip, a, { instanceId: 'inst-5' });
    expect(act(world, INVENTORY_COMMANDS.equip, a, { instanceId: 'inst-6' })).toEqual({ ok: true });
    const items = view(world, a).items;
    expect(items.find((i) => i.slot === 'equip:head')?.instanceId).toBe('inst-6');
    expect(items.find((i) => i.slot === 'bag:5')?.instanceId).toBe('inst-5');
    expect(eventsOf(world.log, 'inventory.mutation_requested')[1]?.mutation.ops).toEqual([
      {
        op: 'swap',
        a: { instanceId: 'inst-6', slot: 'bag:5' },
        b: { instanceId: 'inst-5', slot: 'equip:head' },
      },
    ]);
  });

  it('rejects in the documented order', () => {
    const world = m5World();
    const a = spawnPlayer(world, 'char-a', { inventory: kit() });
    const equip = (instanceId: unknown, actor: EntityId | null = a) =>
      run(world, cmd(INVENTORY_COMMANDS.equip, actor, { instanceId }));
    expect(equip('inst-1', null)).toEqual({ ok: false, reason: 'forbidden' });
    expect(equip(17)).toEqual({ ok: false, reason: 'invalid_payload' });
    expect(equip('inst-1', 999)).toEqual({ ok: false, reason: 'invalid_actor' });
    expect(equip('inst-99')).toEqual({ ok: false, reason: 'not_found' });
    expect(equip('inst-2')).toEqual({ ok: false, reason: 'not_equippable' });
    expect(equip('inst-3')).toEqual({ ok: false, reason: 'wrong_class' });
    expect(equip('inst-4')).toEqual({ ok: false, reason: 'level_too_low' });
    // busy: two requests in one tick
    world.sim.enqueue(cmd(INVENTORY_COMMANDS.equip, a, { instanceId: 'inst-1' }));
    world.sim.enqueue(cmd(INVENTORY_COMMANDS.equip, a, { instanceId: 'inst-5' }));
    const report = world.sim.step();
    expect(report.commands.map((c) => c.result)).toEqual([
      { ok: true },
      { ok: false, reason: 'busy' },
    ]);
    world.sim.step();
    // already worn = not in a bag place
    expect(equip('inst-1')).toEqual({ ok: false, reason: 'not_found' });
    // dead
    applyDamage(contextOf(world.sim), a, 10_000, null);
    world.sim.step();
    expect(world.sim.world.has(a, Dead)).toBe(true);
    expect(equip('inst-5')).toEqual({ ok: false, reason: 'dead' });
  });

  it('lets a high enough level wear the blade (atk speed bonus) and another class its staff', () => {
    const world = m5World();
    const a = spawnPlayer(world, 'char-a', { inventory: kit(), level: 3 });
    const before = world.sim.world.require(a, CombatStats).atkSpeed;
    expect(act(world, INVENTORY_COMMANDS.equip, a, { instanceId: 'inst-4' })).toEqual({ ok: true });
    expect(world.sim.world.require(a, CombatStats).atkSpeed).toBeCloseTo(before * 1.1, 3);
    const m = spawnPlayer(world, 'char-m', { classId: MAGE, inventory: kit() });
    expect(act(world, INVENTORY_COMMANDS.equip, m, { instanceId: 'inst-3' })).toEqual({ ok: true });
    expect(act(world, INVENTORY_COMMANDS.equip, m, { instanceId: 'inst-1' })).toEqual({
      ok: false,
      reason: 'wrong_class',
    });
  });
});

describe('unequip', () => {
  it('moves to the wanted empty bag place, else the first free one; bag_full without room', () => {
    const world = m5World({ bagSlots: 3 });
    const a = spawnPlayer(world, 'char-a', {
      inventory: testInventory([
        ['equip:head', 'item.test_cap'],
        ['equip:left_hand', 'item.test_shield'],
        ['bag:0', 'item.test_fur', 2],
      ]),
    });
    const maxHp = world.sim.world.require(a, Health).maxHp;
    expect(act(world, INVENTORY_COMMANDS.unequip, a, { slot: 'head', toSlot: 'bag:2' })).toEqual({
      ok: true,
    });
    expect(slots(world, a)['bag:2']).toBe('item.test_cap×1');
    // occupied target → first free place
    expect(
      act(world, INVENTORY_COMMANDS.unequip, a, { slot: 'left_hand', toSlot: 'bag:0' }),
    ).toEqual({ ok: true });
    expect(slots(world, a)['bag:1']).toBe('item.test_shield×1');
    expect(world.sim.world.require(a, Health).maxHp).toBe(maxHp - 20);
    expect(eventsOf(world.log, 'inventory.equipment_changed')).toEqual([
      { entity: a, slot: 'head', itemId: null },
      { entity: a, slot: 'left_hand', itemId: null },
    ]);
    expect(run(world, cmd(INVENTORY_COMMANDS.unequip, a, { slot: 'head' }))).toEqual({
      ok: false,
      reason: 'not_found',
    });
    act(world, INVENTORY_COMMANDS.equip, a, { instanceId: 'inst-1' });
    expect(slots(world, a)['equip:head']).toBe('item.test_cap×1');
    // bag 0 fur, 1 shield, 2 empty: fill it, then unequip has no room
    world.db.detach();
    expect(run(world, cmd(INVENTORY_COMMANDS.unequip, a, { slot: 'feet' }))).toEqual({
      ok: false,
      reason: 'not_found',
    });
  });

  it('answers bag_full when no bag place is free', () => {
    const world = m5World({ bagSlots: 1 });
    const a = spawnPlayer(world, 'char-a', {
      inventory: testInventory([
        ['equip:head', 'item.test_cap'],
        ['bag:0', 'item.test_fur', 2],
      ]),
    });
    expect(run(world, cmd(INVENTORY_COMMANDS.unequip, a, { slot: 'head' }))).toEqual({
      ok: false,
      reason: 'bag_full',
    });
    expect(run(world, cmd(INVENTORY_COMMANDS.unequip, a, { slot: 'tail' }))).toEqual({
      ok: false,
      reason: 'invalid_payload',
    });
  });
});

describe('move', () => {
  it('moves, merges stacks (partly at max_stack) and swaps different items', () => {
    const world = m5World({ maxStack: 10 });
    const a = spawnPlayer(world, 'char-a', {
      inventory: testInventory([
        ['bag:0', 'item.test_fur', 5],
        ['bag:1', 'item.test_fur', 3],
        ['bag:2', 'item.test_sword'],
        ['bag:3', 'item.test_fur', 9],
      ]),
    });
    const move = (from: string, to: string) => act(world, INVENTORY_COMMANDS.move, a, { from, to });
    expect(move('bag:2', 'bag:7')).toEqual({ ok: true });
    expect(move('bag:1', 'bag:0')).toEqual({ ok: true });
    expect(slots(world, a)).toEqual({
      'bag:0': 'item.test_fur×8',
      'bag:3': 'item.test_fur×9',
      'bag:7': 'item.test_sword×1',
    });
    expect(move('bag:0', 'bag:3')).toEqual({ ok: true });
    expect(slots(world, a)).toEqual({
      'bag:0': 'item.test_fur×7',
      'bag:3': 'item.test_fur×10',
      'bag:7': 'item.test_sword×1',
    });
    // full stack of the same item → swap; different items → swap
    expect(move('bag:0', 'bag:3')).toEqual({ ok: true });
    expect(slots(world, a)['bag:0']).toBe('item.test_fur×10');
    expect(move('bag:7', 'bag:0')).toEqual({ ok: true });
    expect(slots(world, a)).toEqual({
      'bag:0': 'item.test_sword×1',
      'bag:3': 'item.test_fur×7',
      'bag:7': 'item.test_fur×10',
    });
  });

  it('rejects paper-doll keys, the same place, places beyond the bag and empty sources', () => {
    const world = m5World();
    const a = spawnPlayer(world, 'char-a', {
      inventory: testInventory([['bag:0', 'item.test_fur', 5]]),
    });
    const move = (from: string, to: string) =>
      run(world, cmd(INVENTORY_COMMANDS.move, a, { from, to }));
    expect(move('bag:0', 'equip:head')).toEqual({ ok: false, reason: 'invalid_payload' });
    expect(move('bag:0', 'bag:0')).toEqual({ ok: false, reason: 'invalid_payload' });
    expect(move('bag:0', 'bag:20')).toEqual({ ok: false, reason: 'invalid_payload' });
    expect(move('bag:01', 'bag:2')).toEqual({ ok: false, reason: 'invalid_payload' });
    expect(move('bag:4', 'bag:2')).toEqual({ ok: false, reason: 'not_found' });
  });
});

describe('destroy', () => {
  it('removes the whole stack; destroying worn gear lowers the stats', () => {
    const world = m5World();
    const a = spawnPlayer(world, 'char-a', {
      inventory: testInventory([
        ['bag:0', 'item.test_fur', 5],
        ['equip:left_hand', 'item.test_shield'],
      ]),
    });
    const maxHp = world.sim.world.require(a, Health).maxHp;
    expect(act(world, INVENTORY_COMMANDS.destroy, a, { instanceId: 'inst-1' })).toEqual({
      ok: true,
    });
    expect(act(world, INVENTORY_COMMANDS.destroy, a, { instanceId: 'inst-2' })).toEqual({
      ok: true,
    });
    expect(view(world, a).items).toEqual([]);
    expect(world.sim.world.require(a, Health).maxHp).toBe(maxHp - 20);
    expect(eventsOf(world.log, 'inventory.equipment_changed')).toEqual([
      { entity: a, slot: 'left_hand', itemId: null },
    ]);
    expect(run(world, cmd(INVENTORY_COMMANDS.destroy, a, { instanceId: 'inst-1' }))).toEqual({
      ok: false,
      reason: 'not_found',
    });
    expect(world.db.ledgerOf('char-a').map((r) => [r.reason, r.op, r.qtyDelta])).toEqual([
      ['starter_kit', 'create', 5],
      ['starter_kit', 'create', 1],
      ['destroy', 'delete', -5],
      ['destroy', 'delete', -1],
    ]);
  });
});

describe('use', () => {
  const potions = () =>
    testInventory([
      ['bag:0', 'item.test_draught', 3],
      ['bag:1', 'item.test_tonic', 1],
      ['bag:2', 'item.test_sword'],
    ]);

  it('heals on commit (clamped), consumes one and starts the shared cooldown', () => {
    const world = m5World();
    const a = spawnPlayer(world, 'char-a', { inventory: potions() });
    const w = world.sim.world;
    const maxHp = w.require(a, Health).maxHp;
    applyDamage(contextOf(world.sim), a, 20, null);
    const result = run(world, cmd(INVENTORY_COMMANDS.use, a, { instanceId: 'inst-1' }));
    expect(result).toEqual({ ok: true });
    expect(w.require(a, Health).hp).toBe(maxHp - 20); // not before the commit
    expect(useCooldownLeftMs(contextOf(world.sim), a)).toBe(10_000);
    world.sim.step();
    expect(w.require(a, Health).hp).toBe(maxHp);
    expect(slots(world, a)['bag:0']).toBe('item.test_draught×2');
    expect(eventsOf(world.log, 'inventory.item_used')).toEqual([
      { entity: a, itemId: 'item.test_draught', kind: 'restore_hp', amount: 20 },
    ]);
    applyDamage(contextOf(world.sim), a, 50, null);
    expect(run(world, cmd(INVENTORY_COMMANDS.use, a, { instanceId: 'inst-1' }))).toEqual({
      ok: false,
      reason: 'cooldown',
    });
    runTicks(world.sim, 100);
    expect(useCooldownLeftMs(contextOf(world.sim), a)).toBe(0);
    expect(act(world, INVENTORY_COMMANDS.use, a, { instanceId: 'inst-1' })).toEqual({ ok: true });
  });

  it('rejects not_found (worn or unknown), not_usable and not_needed', () => {
    const world = m5World();
    const a = spawnPlayer(world, 'char-a', { inventory: potions() });
    const use = (instanceId: string) => run(world, cmd(INVENTORY_COMMANDS.use, a, { instanceId }));
    expect(use('inst-9')).toEqual({ ok: false, reason: 'not_found' });
    expect(use('inst-3')).toEqual({ ok: false, reason: 'not_usable' });
    expect(use('inst-1')).toEqual({ ok: false, reason: 'not_needed' });
    expect(use('inst-2')).toEqual({ ok: false, reason: 'not_needed' });
    const mana = world.sim.world.require(a, Mana);
    world.sim.world.add(a, Mana, { mp: mana.maxMp - 5, maxMp: mana.maxMp });
    expect(act(world, INVENTORY_COMMANDS.use, a, { instanceId: 'inst-2' })).toEqual({ ok: true });
    expect(world.sim.world.require(a, Mana).mp).toBe(mana.maxMp);
    expect(eventsOf(world.log, 'inventory.item_used')).toEqual([
      { entity: a, itemId: 'item.test_tonic', kind: 'restore_mp', amount: 5 },
    ]);
  });

  it('enforces req_level (M6.2 potions): too low is refused without a cooldown, the level is enough', () => {
    const world = m5World();
    const inventory = () => testInventory([['bag:0', 'item.test_elixir', 2]]);
    const low = spawnPlayer(world, 'char-low', { inventory: inventory(), level: 2 });
    const high = spawnPlayer(world, 'char-high', { inventory: inventory(), level: 3 });
    for (const entity of [low, high]) applyDamage(contextOf(world.sim), entity, 20, null);
    const use = cmd(INVENTORY_COMMANDS.use, low, { instanceId: 'inst-1' });
    expect(run(world, use)).toEqual({ ok: false, reason: 'level_too_low' });
    expect(useCooldownLeftMs(contextOf(world.sim), low)).toBe(0);
    expect(slots(world, low)['bag:0']).toBe('item.test_elixir×2');
    expect(act(world, INVENTORY_COMMANDS.use, high, { instanceId: 'inst-1' })).toEqual({
      ok: true,
    });
    expect(slots(world, high)['bag:0']).toBe('item.test_elixir×1');
  });

  it('gives the cooldown back when the DB refuses the use', () => {
    const world = m5World();
    const a = spawnPlayer(world, 'char-a', { inventory: potions() });
    applyDamage(contextOf(world.sim), a, 20, null);
    world.db.failNext('db_error');
    expect(act(world, INVENTORY_COMMANDS.use, a, { instanceId: 'inst-1' })).toEqual({ ok: true });
    expect(world.sim.world.has(a, UseCooldown)).toBe(false);
    expect(slots(world, a)['bag:0']).toBe('item.test_draught×3');
    expect(eventsOf(world.log, 'inventory.mutation_failed')).toMatchObject([
      { reason: 'db_error', mutation: { reason: 'use' } },
    ]);
    expect(act(world, INVENTORY_COMMANDS.use, a, { instanceId: 'inst-1' })).toEqual({ ok: true });
    expect(slots(world, a)['bag:0']).toBe('item.test_draught×2');
  });
});

describe('grant (GM)', () => {
  it('grants items and money with gained and sourceRef', () => {
    const world = m5World();
    const a = spawnPlayer(world, 'char-a');
    const grant = (itemId: string, qty: number) =>
      act(world, INVENTORY_COMMANDS.grant, null, { entity: a, itemId, qty, sourceRef: 'gm:7' });
    expect(grant('item.test_fur', 12)).toEqual({ ok: true });
    expect(grant('currency.test_coin', 250)).toEqual({ ok: true });
    expect(view(world, a)).toMatchObject({ revision: 2, currency: 250 });
    expect(slots(world, a)).toEqual({ 'bag:0': 'item.test_fur×12' });
    expect(
      eventsOf(world.log, 'inventory.mutation_requested').map((e) => e.mutation),
    ).toMatchObject([
      { reason: 'gm_grant', sourceRef: 'gm:7', gained: [{ itemId: 'item.test_fur', qty: 12 }] },
      {
        reason: 'gm_grant',
        sourceRef: 'gm:7',
        gained: [{ itemId: 'currency.test_coin', qty: 250 }],
        ops: [{ op: 'currency', delta: 250 }],
      },
    ]);
  });

  it('rejects invalid_actor, unknown_item, busy and bag_full', () => {
    const world = m5World({ bagSlots: 1 });
    const a = spawnPlayer(world, 'char-a');
    const grant = (entity: EntityId, itemId: string, qty = 1) =>
      run(world, cmd(INVENTORY_COMMANDS.grant, null, { entity, itemId, qty }));
    expect(grant(999, 'item.test_fur')).toEqual({ ok: false, reason: 'invalid_actor' });
    expect(grant(a, 'item.nope')).toEqual({ ok: false, reason: 'unknown_item' });
    expect(grant(a, 'item.test_cap', 2)).toEqual({ ok: false, reason: 'bag_full' });
    world.sim.enqueue(
      cmd(INVENTORY_COMMANDS.grant, null, { entity: a, itemId: 'item.test_fur', qty: 1 }),
    );
    world.sim.enqueue(
      cmd(INVENTORY_COMMANDS.grant, null, { entity: a, itemId: 'item.test_fur', qty: 1 }),
    );
    expect(world.sim.step().commands.map((c) => c.result)).toEqual([
      { ok: true },
      { ok: false, reason: 'busy' },
    ]);
  });
});

describe('reload', () => {
  it('replaces the view, refreshes gear and stats and emits reloaded', () => {
    const world = m5World();
    const a = spawnPlayer(world, 'char-a', {
      inventory: testInventory([['bag:0', 'item.test_fur', 2]]),
    });
    const maxHp = world.sim.world.require(a, Health).maxHp;
    const snapshot = testInventory([['equip:left_hand', 'item.test_shield']], 9, 6);
    expect(run(world, cmd(INVENTORY_COMMANDS.reload, null, { entity: a, snapshot }))).toEqual({
      ok: true,
    });
    expect(view(world, a)).toEqual(snapshot);
    expect(world.sim.world.require(a, Health).maxHp).toBe(maxHp + 20);
    expect(eventsOf(world.log, 'inventory.equipment_changed')).toEqual([
      { entity: a, slot: 'left_hand', itemId: 'item.test_shield' },
    ]);
    expect(eventsOf(world.log, 'inventory.reloaded')).toEqual([{ entity: a, revision: 6 }]);
  });

  it('is refused with busy while a mutation is pending', () => {
    const world = m5World({ commit: { delayTicks: 5 } });
    const a = spawnPlayer(world, 'char-a', {
      inventory: testInventory([['bag:0', 'item.test_fur', 2]]),
    });
    run(world, cmd(INVENTORY_COMMANDS.destroy, a, { instanceId: 'inst-1' }));
    const snapshot = testInventory([], 0, 9);
    expect(run(world, cmd(INVENTORY_COMMANDS.reload, null, { entity: a, snapshot }))).toEqual({
      ok: false,
      reason: 'busy',
    });
    expect(run(world, cmd(INVENTORY_COMMANDS.reload, null, { entity: 999, snapshot }))).toEqual({
      ok: false,
      reason: 'invalid_actor',
    });
  });
});

describe('ledger and determinism', () => {
  function session(seed: number) {
    const world = m5World({ seed, maxStack: 10 });
    const a = spawnPlayer(world, 'char-a', {
      inventory: testInventory([
        ['bag:0', 'item.test_fur', 4],
        ['bag:1', 'item.test_sword'],
        ['bag:2', 'item.test_draught', 2],
      ]),
    });
    act(world, INVENTORY_COMMANDS.grant, null, { entity: a, itemId: 'item.test_fur', qty: 13 });
    act(world, INVENTORY_COMMANDS.equip, a, { instanceId: 'inst-2' });
    act(world, INVENTORY_COMMANDS.move, a, { from: 'bag:0', to: 'bag:3' });
    act(world, INVENTORY_COMMANDS.grant, null, { entity: a, itemId: 'currency.test_coin', qty: 8 });
    act(world, INVENTORY_COMMANDS.destroy, a, { instanceId: 'inst-3' });
    act(world, INVENTORY_COMMANDS.unequip, a, { slot: 'right_hand' });
    return { world, a, digest: JSON.stringify(world.log) };
  }

  it('keeps ledger totals equal to the holdings and the sim view equal to the DB', () => {
    const { world, a } = session(42);
    const db = world.db.snapshotOf('char-a');
    expect(db).toEqual(view(world, a));
    expect(
      totalsEqual(ledgerTotals(world.db.ledgerOf('char-a')), snapshotTotals(view(world, a))),
    ).toBe(true);
  });

  it('two runs with the same seed produce the same events', () => {
    expect(session(42).digest).toBe(session(42).digest);
  });
});

describe('fixture classes', () => {
  it('uses the fighter class by default', () => {
    const world = m5World();
    const a = spawnPlayer(world, 'char-a');
    expect(world.sim.world.require(a, Inventory).characterId).toBe('char-a');
    expect(FIGHTER).toBe('class.test_fighter');
  });
});
