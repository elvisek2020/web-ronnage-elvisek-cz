/**
 * Scenarios of `chest` (docs/modules/chest.md): the trade fixture with a trader that keeps the chests, the fake database, one
 * account with two characters (`char-a`, `char-b`) and one with `char-c`. Never the real game content.
 */
import type { ChestKind, InventorySnapshot } from '@ronnage/shared';
import { ledgerTotals, snapshotTotals, totalsEqual } from '@ronnage/shared';
import { describe, expect, it } from 'vitest';
import type { EntityId } from '../../core';
import { runTicks, TEST_KEEPER_ID, TEST_TRADER_ID } from '../../testing';
import { eventsOf } from '../../testing/inventory-fixture';
import {
  placeDrop,
  tradeWorld,
  type TradeWorld,
  type TradeWorldOptions,
} from '../../testing/trade-fixture';
import { INVENTORY_COMMANDS, inventoryOf, inventorySnapshotOf } from '../inventory';
import { NPC_COMMANDS } from '../npc';
import { Player } from '../presence';
import { Position } from '../spatial';
import { applyDamage } from '../vitals';
import { CHEST_COMMANDS, chestViewOf } from './index';

const AT = { x: 57, z: 50 };
const npcId = TEST_TRADER_ID;
const DRAUGHT = 'item.trade_draught';
const MACE = 'item.trade_mace';
const PELT = 'item.trade_pelt';
type Row = readonly [slot: string, itemId: string, qty?: number];

const accountOf = (characterId: string) => (characterId === 'char-c' ? 'other' : 'account');
const worldOf = (options: TradeWorldOptions = {}) =>
  tradeWorld({ chests: {}, accountOf, ...options });

/** Instance ids are `<name><n>`: `a0`, `a1`, … */
function stuff(name: string, rows: readonly Row[], currency = 0): InventorySnapshot {
  const items = rows.map(([slot, itemId, qty = 1], n) => ({
    slot,
    itemId,
    qty,
    instanceId: `${name}${n}`,
  }));
  return { revision: 1, currency, items };
}
const open = (world: TradeWorld, player: EntityId) =>
  world.run(NPC_COMMANDS.interact, player, { npcId, open: 'chest' });
/** A character of level 6 beside its open chests, unless said otherwise. */
function at(
  world: TradeWorld,
  name: 'a' | 'b' | 'c',
  rows: readonly Row[] = [],
  options: { currency?: number; level?: number } = {},
): EntityId {
  const player = world.spawn(`char-${name}`, AT, {
    inventory: stuff(name, rows, options.currency),
    level: options.level ?? 6,
  });
  expect(open(world, player)).toEqual({ ok: true });
  runTicks(world.sim, 1);
  return player;
}

const copyOf = <T>(data: T): T => JSON.parse(JSON.stringify(data)) as T;
type Lines = Array<[instanceId: string, qty: number, to?: string]>;
const transfer =
  (action: 'put' | 'take') =>
  (world: TradeWorld, player: EntityId, chest: ChestKind, lines: Lines, gold?: number) =>
    world.run(CHEST_COMMANDS[action], player, {
      npcId,
      chest,
      lines: lines.map(([instanceId, qty, to]) => ({ instanceId, qty, ...(to && { to }) })),
      ...(gold !== undefined && { gold }),
    });
const put = transfer('put');
const take = transfer('take');
const sort = (world: TradeWorld, player: EntityId, chest: ChestKind = 'own') =>
  world.run(CHEST_COMMANDS.sort, player, { npcId, chest });

const rejected = (world: TradeWorld) => eventsOf(world.log, 'chest.rejected');
const reasons = (world: TradeWorld) => rejected(world).map((event) => event.reason);
const opened = (world: TradeWorld) => eventsOf(world.log, 'chest.opened');
const changed = (world: TradeWorld) => eventsOf(world.log, 'chest.changed');
const rowsOf = (items: ReadonlyArray<{ slot: string; itemId: string; qty: number }> = []) =>
  items.map(({ slot, itemId, qty }) => [slot, itemId, qty]);
const bagOf = (world: TradeWorld, player: EntityId) =>
  rowsOf(inventorySnapshotOf(world.sim.world, player)?.items);
const inside = (world: TradeWorld, player: EntityId, kind: ChestKind) =>
  rowsOf(chestViewOf(world.sim.world, player)?.[kind].items);

/** Every side of the fake database is explained by its ledger, and nothing was made or lost. */
function expectBalanced(world: TradeWorld): void {
  for (const { chest, ledger } of world.db.chests()) {
    expect(totalsEqual(ledgerTotals(ledger), snapshotTotals(chest)), chest.chestId).toBe(true);
  }
  for (const id of ['char-a', 'char-b', 'char-c']) {
    const bag = world.db.snapshotOf(id);
    if (!bag) continue;
    expect(totalsEqual(ledgerTotals(world.db.ledgerOf(id)), snapshotTotals(bag)), id).toBe(true);
  }
}

describe('the window', () => {
  it('opens with a reading and closes with the conversation', () => {
    const world = worldOf({ delayTicks: 3 });
    const player = world.spawn('char-a', AT, { inventory: stuff('a', []) });
    open(world, player);
    expect(eventsOf(world.log, 'chest.load_requested')).toEqual([
      { entity: player, npcId, withBag: false },
    ]);
    expect(chestViewOf(world.sim.world, player)).toBeUndefined();
    // Asked twice while the first reading runs: one is enough.
    open(world, player);
    expect(eventsOf(world.log, 'chest.load_requested')).toHaveLength(1);
    runTicks(world.sim, 3);
    expect(opened(world)).toMatchObject([
      { entity: player, npcId, own: { kind: 'own', revision: 0 }, shared: { kind: 'shared' } },
    ]);
    world.run(NPC_COMMANDS.close, player, {});
    expect(chestViewOf(world.sim.world, player)).toBeUndefined();
    expect(put(world, player, 'own', [], 1).ok).toBe(false);
    expect(reasons(world)).toEqual(['no_session']);
  });

  it('a talk that begins anew at the same keeper shuts it, another node does not', () => {
    const world = worldOf();
    const player = at(world, 'a');
    world.run(NPC_COMMANDS.interact, player, { npcId });
    expect(chestViewOf(world.sim.world, player)).toBeUndefined();
    world.run(NPC_COMMANDS.choose, player, { npcId, node: 'first', option: 'chest' });
    world.sim.step();
    world.run(NPC_COMMANDS.choose, player, { npcId, node: 'first', option: 'news' });
    expect(chestViewOf(world.sim.world, player)).toBeDefined();
  });

  it('a reading that failed says so once; asking again helps', () => {
    const world = worldOf();
    const player = world.spawn('char-a', AT, { inventory: stuff('a', []) });
    world.db.failNextRead();
    open(world, player);
    world.sim.step();
    expect(rejected(world)).toEqual([{ entity: player, npcId, action: 'open', reason: 'failed' }]);
    expect(opened(world)).toEqual([]);
    open(world, player);
    world.sim.step();
    expect(opened(world)).toHaveLength(1);
  });

  it('a reading that comes after the window closed or the character left does nothing', () => {
    const world = worldOf({ delayTicks: 3 });
    const player = world.spawn('char-a', AT, { inventory: stuff('a', []) });
    open(world, player);
    world.run(NPC_COMMANDS.close, player, {});
    runTicks(world.sim, 5);
    open(world, player);
    world.leave('char-a');
    runTicks(world.sim, 5);
    expect([opened(world), rejected(world)]).toEqual([[], []]);
  });

  it('only the room answers a reading', () => {
    const world = worldOf();
    const player = at(world, 'a');
    const payload = { entity: player, npcId, chests: null };
    expect(world.run(CHEST_COMMANDS.loaded, player, payload)).toEqual({
      ok: false,
      reason: 'forbidden',
    });
    expect(world.run(CHEST_COMMANDS.loaded, null, { entity: player }).ok).toBe(false);
  });
});

describe('moves', () => {
  it('change nothing before the commit, then bag, chest and both ledgers together', () => {
    const world = worldOf({ delayTicks: 2 });
    const player = at(world, 'a', [
      ['bag:0', PELT, 5],
      ['bag:1', MACE],
    ]);
    runTicks(world.sim, 5);
    const lines: Lines = [
      ['a0', 3],
      ['a1', 1],
    ];
    expect(put(world, player, 'own', lines)).toEqual({ ok: true });
    expect(bagOf(world, player)).toHaveLength(2);
    runTicks(world.sim, 3);
    expect(bagOf(world, player)).toEqual([['bag:0', PELT, 2]]);
    expect(inside(world, player, 'own')).toEqual([
      ['chest:0', PELT, 3],
      ['chest:1', MACE, 1],
    ]);
    expect(changed(world)).toMatchObject([
      {
        entity: player,
        mine: true,
        change: { kind: 'own', revision: 1, removed: [], upserted: [{ qty: 3 }, { qty: 1 }] },
      },
    ]);
    expect(changed(world)[0]?.change).not.toHaveProperty('currency');
    expect(eventsOf(world.log, 'inventory.committed').at(-1)?.mutation).toMatchObject({
      reason: 'chest_put',
      sourceRef: npcId,
    });
    expect(eventsOf(world.log, 'inventory.committed').at(-1)?.mutation).not.toHaveProperty(
      'gained',
    );
    expect(take(world, player, 'own', [['a1', 1, 'bag:7']])).toEqual({ ok: true });
    runTicks(world.sim, 3);
    // The mace is still the same mace.
    expect(inventoryOf(world.sim.world, player)?.items['bag:7']?.instanceId).toBe('a1');
    expect(changed(world).at(-1)?.change).toMatchObject({ removed: ['chest:1'], upserted: [] });
    expectBalanced(world);
  });

  it('money goes only into the shared chest', () => {
    const world = worldOf();
    const player = at(world, 'a', [], { currency: 50 });
    put(world, player, 'own', [], 20);
    put(world, player, 'shared', [], 51);
    expect(rejected(world)).toEqual([
      { entity: player, npcId, action: 'put', reason: 'invalid' },
      { entity: player, npcId, action: 'put', reason: 'not_enough_gold', missing: 1 },
    ]);
    expect(put(world, player, 'shared', [], 20)).toEqual({ ok: true });
    world.sim.step();
    expect(inventoryOf(world.sim.world, player)?.currency).toBe(30);
    expect(changed(world).at(-1)?.change).toMatchObject({ currency: 20, upserted: [] });
    take(world, player, 'shared', [], 21);
    expect(rejected(world).at(-1)).toMatchObject({ reason: 'not_enough_gold', missing: 1 });
    take(world, player, 'shared', [], 20);
    world.sim.step();
    expect(inventoryOf(world.sim.world, player)?.currency).toBe(50);
    expectBalanced(world);
  });

  it('refuses in order, each time once', () => {
    const world = worldOf({ delayTicks: 1 });
    const player = at(world, 'a', [
      ['equip:head', 'item.trade_cap'],
      ['bag:0', PELT, 2],
    ]);
    world.sim.step();
    const bad = world.run(CHEST_COMMANDS.put, player, { npcId, chest: 'own', lines: [] });
    expect(bad).toEqual({ ok: false, reason: 'invalid' });
    world.run(CHEST_COMMANDS.put, player, {
      npcId: TEST_KEEPER_ID,
      chest: 'own',
      lines: [{ instanceId: 'a1', qty: 1 }],
    });
    put(world, player, 'own', [['nobody', 1]]);
    put(world, player, 'own', [['a0', 1]]);
    put(world, player, 'own', [['a1', 3]]);
    put(world, player, 'own', [['a1', 2, 'chest:48']]);
    expect(put(world, player, 'own', [['a1', 1]]).ok).toBe(true);
    put(world, player, 'own', [['a1', 1]]);
    expect(reasons(world)).toEqual([
      'invalid',
      'no_session',
      'not_found',
      'equipped',
      'not_found',
      'invalid',
      'busy',
    ]);
    runTicks(world.sim, 3);
    world.sim.world.add(player, Position, { x: 40, z: 50, heading: 0 });
    put(world, player, 'own', [['a1', 1]]);
    expect(reasons(world).at(-1)).toBe('out_of_range');
    // Nobody to answer.
    expect(put(world, 9999, 'own', [['a1', 1]])).toEqual({ ok: false, reason: 'invalid' });
    expect(reasons(world)).toHaveLength(8);
  });

  it('the dead and the bots of the server have none', () => {
    const world = worldOf();
    const player = at(world, 'a', [['bag:0', PELT, 2]]);
    const { characterId, name, classId } = world.sim.world.require(player, Player);
    world.sim.world.add(player, Player, { characterId, name, classId, bot: true });
    put(world, player, 'own', [['a0', 1]]);
    expect(reasons(world)).toEqual(['invalid']);
    applyDamage(world.sim, player, 1e9, null);
    put(world, player, 'own', [['a0', 1]]);
    expect(reasons(world).at(-1)).toBe('dead');
    expect(chestViewOf(world.sim.world, player)).toBeUndefined();
  });

  it('waits behind an automatic pickup, and answers once when it is refused then', () => {
    const world = worldOf({ delayTicks: 4 });
    const player = at(world, 'a', [['bag:0', MACE]]);
    runTicks(world.sim, 6);
    placeDrop(world, AT);
    world.sim.step();
    expect(eventsOf(world.log, 'loot.claimed')).toHaveLength(1);
    expect(put(world, player, 'own', [['a0', 1]])).toEqual({ ok: true });
    expect(put(world, player, 'own', [['a0', 1]])).toEqual({ ok: false, reason: 'busy' });
    runTicks(world.sim, 12);
    expect(inside(world, player, 'own')).toEqual([['chest:0', MACE, 1]]);
    placeDrop(world, AT);
    world.sim.step();
    put(world, player, 'own', [['a0', 1]]);
    runTicks(world.sim, 12);
    expect(reasons(world)).toEqual(['busy', 'not_found']);
    expectBalanced(world);
  });

  it('sorts, and shows the chest when there is nothing to do', () => {
    const world = worldOf();
    const player = at(world, 'a', [
      ['bag:0', PELT, 5],
      ['bag:1', DRAUGHT, 1],
      ['bag:2', MACE],
    ]);
    put(world, player, 'own', [
      ['a0', 5],
      ['a1', 1],
      ['a2', 1],
    ]);
    world.sim.step();
    expect(sort(world, player)).toEqual({ ok: true });
    world.sim.step();
    expect(inside(world, player, 'own')).toEqual([
      ['chest:0', MACE, 1],
      ['chest:1', DRAUGHT, 1],
      ['chest:2', PELT, 5],
    ]);
    const { requested } = world.db.stats;
    const before = opened(world).length;
    expect(sort(world, player)).toEqual({ ok: true });
    expect([world.db.stats.requested, opened(world).length]).toEqual([requested, before + 1]);
    expect(rejected(world)).toEqual([]);
  });
});

describe('the shared chest', () => {
  it('takes things only from the level of the rules on, also in exchange; taking is free', () => {
    const world = worldOf();
    const big = at(world, 'a', [['bag:0', MACE]], { currency: 9 });
    const small = at(world, 'b', [['bag:0', PELT, 1]], { level: 4, currency: 9 });
    put(world, big, 'shared', [['a0', 1]], 9);
    world.sim.step();
    const entity = small;
    const refused = { entity, npcId, reason: 'level_too_low', level: 5 };
    put(world, small, 'shared', [['b0', 1]]);
    put(world, small, 'shared', [], 9);
    // Before anything else is looked at.
    put(world, small, 'shared', [['nobody', 1]]);
    take(world, small, 'shared', [['a0', 1, 'bag:0']]);
    expect(rejected(world)).toEqual([
      ...Array<unknown>(3).fill({ ...refused, action: 'put' }),
      { ...refused, action: 'take' },
    ]);
    expect(put(world, small, 'own', [['b0', 1]])).toEqual({ ok: true });
    world.sim.step();
    expect(take(world, small, 'shared', [['a0', 1]], 9)).toEqual({ ok: true });
    world.sim.step();
    expect(bagOf(world, small)).toEqual([['bag:0', MACE, 1]]);
    expect(inventoryOf(world.sim.world, small)?.currency).toBe(18);
    expectBalanced(world);
  });

  it('both characters see every change, a stranger none', () => {
    const world = worldOf();
    const a = at(world, 'a', [['bag:0', PELT, 5]]);
    const b = at(world, 'b');
    const c = at(world, 'c');
    put(world, a, 'shared', [['a0', 5]]);
    world.sim.step();
    expect(changed(world).map(({ entity, mine }) => [entity, mine])).toEqual([
      [a, true],
      [b, false],
    ]);
    expect(changed(world)[0]?.change).toEqual(changed(world)[1]?.change);
    expect([inside(world, b, 'shared').length, inside(world, c, 'shared').length]).toEqual([1, 0]);
    // The own chest of one is nobody else's.
    take(world, b, 'shared', [['a0', 5]]);
    world.sim.step();
    put(world, b, 'own', [['a0', 5]]);
    world.sim.step();
    expect(changed(world).slice(4)).toMatchObject([{ entity: b, change: { kind: 'own' } }]);
    expectBalanced(world);
  });

  it('two hands on one thing: one gets it, the other sees the chest as it is', () => {
    const world = worldOf();
    const a = at(world, 'a', [['bag:0', MACE]]);
    const b = at(world, 'b');
    put(world, a, 'shared', [['a0', 1]]);
    world.sim.step();
    const shown = opened(world).length;
    const payload = { npcId, chest: 'shared', lines: [{ instanceId: 'a0', qty: 1 }] };
    world.sim.enqueue({ type: CHEST_COMMANDS.take, actor: b, payload });
    world.sim.enqueue({ type: CHEST_COMMANDS.take, actor: a, payload });
    runTicks(world.sim, 3);
    expect(rejected(world)).toEqual([{ entity: a, npcId, action: 'take', reason: 'changed' }]);
    expect(bagOf(world, b)).toHaveLength(1);
    expect(bagOf(world, a)).toEqual([]);
    expect([inside(world, a, 'shared'), inside(world, b, 'shared')]).toEqual([[], []]);
    // The bag was right all the time, so only the chests are read.
    expect(eventsOf(world.log, 'chest.load_requested').every(({ withBag }) => !withBag)).toBe(true);
    expect(opened(world).slice(shown)).toMatchObject([{ entity: a }]);
    expectBalanced(world);
  });

  it('a move whose character left reaches the other one from the database', () => {
    const world = worldOf({ delayTicks: 2 });
    const a = at(world, 'a', [['bag:0', MACE]]);
    const b = at(world, 'b');
    runTicks(world.sim, 5);
    put(world, a, 'shared', [['a0', 1]]);
    world.leave('char-a');
    runTicks(world.sim, 6);
    expect(eventsOf(world.log, 'inventory.committed').at(-1)?.applied).toBe(false);
    expect(changed(world)).toEqual([]);
    expect(inside(world, b, 'shared')).toEqual([['chest:0', MACE, 1]]);
    expectBalanced(world);
  });
});

describe('the database is right', () => {
  it('a window closed during a move: the bag follows, the next opening shows the chest', () => {
    const world = worldOf({ delayTicks: 2 });
    const player = at(world, 'a', [['bag:0', MACE]]);
    runTicks(world.sim, 3);
    put(world, player, 'own', [['a0', 1]]);
    world.run(NPC_COMMANDS.close, player, {});
    runTicks(world.sim, 4);
    expect([bagOf(world, player), changed(world), rejected(world)]).toEqual([[], [], []]);
    open(world, player);
    runTicks(world.sim, 4);
    expect(inside(world, player, 'own')).toEqual([['chest:0', MACE, 1]]);
  });

  it('a lost answer reads the bag and the chests again, for everybody who looks', () => {
    const world = worldOf();
    const a = at(world, 'a', [['bag:0', MACE]]);
    const b = at(world, 'b');
    world.db.loseNextAnswer();
    put(world, a, 'shared', [['a0', 1]]);
    world.sim.step();
    expect(reasons(world)).toEqual(['failed']);
    expect(eventsOf(world.log, 'chest.load_requested').at(-1)?.withBag).toBe(true);
    world.sim.step();
    const types = world.log.map(({ type }) => type);
    expect(types.lastIndexOf('inventory.reloaded')).toBeLessThan(types.lastIndexOf('chest.opened'));
    expect(bagOf(world, a)).toEqual([]);
    expect(inside(world, a, 'shared')).toEqual([['chest:0', MACE, 1]]);
    expect(inside(world, b, 'shared')).toEqual([['chest:0', MACE, 1]]);
    expect(take(world, a, 'shared', [['a0', 1]])).toEqual({ ok: true });
    world.sim.step();
    expect(bagOf(world, a)).toHaveLength(1);
    expectBalanced(world);
  });

  it('… also when the window is closed by then', () => {
    const world = worldOf({ delayTicks: 2 });
    const player = at(world, 'a', [['bag:0', MACE]]);
    runTicks(world.sim, 3);
    world.db.loseNextAnswer();
    put(world, player, 'own', [['a0', 1]]);
    world.run(NPC_COMMANDS.close, player, {});
    const shown = opened(world).length;
    runTicks(world.sim, 8);
    expect(bagOf(world, player)).toEqual([]);
    expect(opened(world)).toHaveLength(shown);
  });

  it('… and when its character left, the other one looks itself', () => {
    const world = worldOf({ delayTicks: 2 });
    const a = at(world, 'a', [['bag:0', MACE]]);
    const b = at(world, 'b');
    runTicks(world.sim, 5);
    world.db.loseNextAnswer();
    put(world, a, 'shared', [['a0', 1]]);
    world.leave('char-a');
    runTicks(world.sim, 8);
    expect(inside(world, b, 'shared')).toEqual([['chest:0', MACE, 1]]);
  });

  it.each(['invalid_state', 'not_found'] as const)('%s reads everything again, too', (reason) => {
    const world = worldOf();
    const player = at(world, 'a', [['bag:0', MACE]]);
    world.db.failNext(reason);
    put(world, player, 'own', [['a0', 1]]);
    runTicks(world.sim, 2);
    expect(reasons(world)).toEqual(['failed']);
    expect(eventsOf(world.log, 'inventory.reloaded')).toHaveLength(1);
    expect(put(world, player, 'own', [['a0', 1]])).toEqual({ ok: true });
  });

  it('over the budget of a guest nothing happened, so nothing is read again', () => {
    const world = worldOf();
    const player = at(world, 'a', [['bag:0', MACE]]);
    const reads = eventsOf(world.log, 'chest.load_requested').length;
    world.db.failNext('too_fast');
    put(world, player, 'own', [['a0', 1]]);
    runTicks(world.sim, 2);
    expect(reasons(world)).toEqual(['too_fast']);
    expect(eventsOf(world.log, 'chest.load_requested')).toHaveLength(reads);
    expect(put(world, player, 'own', [['a0', 1]])).toEqual({ ok: true });
    runTicks(world.sim, 2);
    expect(inside(world, player, 'own')).toEqual([['chest:0', MACE, 1]]);
  });

  it('an older picture never replaces a newer one', () => {
    const world = worldOf();
    const a = at(world, 'a', [['bag:0', PELT, 5]]);
    const { own, shared } = chestViewOf(world.sim.world, a)!;
    put(world, a, 'own', [['a0', 5]]);
    world.sim.step();
    const reads = eventsOf(world.log, 'chest.load_requested').length;
    const shown = opened(world).length;
    world.run(CHEST_COMMANDS.loaded, null, { entity: a, npcId, chests: { own, shared } });
    expect(inside(world, a, 'own')).toHaveLength(1);
    expect(eventsOf(world.log, 'chest.load_requested')).toHaveLength(reads + 1);
    world.sim.step();
    expect(opened(world)).toHaveLength(shown + 1);
    expect(inside(world, a, 'own')).toHaveLength(1);
  });

  it('… but a database that was put back wins after three tries', () => {
    const world = worldOf();
    const a = at(world, 'a', [['bag:0', PELT, 5]]);
    const old = copyOf(chestViewOf(world.sim.world, a)!);
    put(world, a, 'own', [['a0', 5]]);
    world.sim.step();
    world.db.detach();
    const payload = { entity: a, npcId, chests: old };
    for (let i = 0; i < 4; i++) world.run(CHEST_COMMANDS.loaded, null, payload);
    expect(chestViewOf(world.sim.world, a)?.own.revision).toBe(0);
  });

  it('a revision missing in between asks for a reading', () => {
    const world = worldOf();
    const a = at(world, 'a', [['bag:0', PELT, 5]]);
    const b = at(world, 'b');
    const view = chestViewOf(world.sim.world, b)!;
    // The view of B missed something.
    view.shared = { ...view.shared, revision: -1 };
    put(world, a, 'shared', [['a0', 5]]);
    runTicks(world.sim, 2);
    expect(changed(world).map(({ entity }) => entity)).toEqual([a]);
    expect(inside(world, b, 'shared')).toHaveLength(1);
  });

  it('a stale bag is no loss: the move fails and nothing moved', () => {
    const world = worldOf();
    const a = at(world, 'a', [['bag:0', PELT, 5]]);
    world.db.failNext('conflict');
    put(world, a, 'own', [['a0', 5]]);
    runTicks(world.sim, 2);
    expect(reasons(world)).toEqual(['failed']);
    // The room reloads the bag of a `conflict` itself (ADR 0027).
    expect(eventsOf(world.log, 'chest.load_requested').at(-1)?.withBag).toBe(false);
    expect(bagOf(world, a)).toEqual([['bag:0', PELT, 5]]);
  });
});

describe('the budget of ledger rows', () => {
  it('is one for the account, outlives the character and fills again with time', () => {
    const world = worldOf({ chests: { ledger_burst: 6, ledger_per_s: 2 } });
    const a = at(world, 'a', [
      ['bag:0', MACE],
      ['bag:1', MACE],
    ]);
    const b = at(world, 'b', [['bag:0', MACE]]);
    // Two whole things: four rows. Two are left, one thing.
    const both: Lines = [
      ['a0', 1],
      ['a1', 1],
    ];
    expect(put(world, a, 'own', both).ok).toBe(true);
    expect(put(world, b, 'own', [['b0', 1]]).ok).toBe(true);
    world.sim.step();
    take(world, a, 'own', [['a0', 1]]);
    take(world, b, 'own', [['b0', 1]]);
    world.leave('char-a');
    const again = world.spawn('char-a', AT, { inventory: world.db.snapshotOf('char-a')! });
    open(world, again);
    world.sim.step();
    take(world, again, 'own', [['a0', 1]]);
    expect(reasons(world)).toEqual(['too_fast', 'too_fast', 'too_fast']);
    // A stranger is not slowed down.
    const c = at(world, 'c', [['bag:0', MACE]]);
    expect(put(world, c, 'own', [['c0', 1]]).ok).toBe(true);
    // Order inside a chest is no ledger row.
    const move = { npcId, chest: 'own', from: 'chest:0', to: 'chest:5' };
    expect(world.run(CHEST_COMMANDS.move, again, move).ok).toBe(true);
    runTicks(world.sim, 10);
    expect(take(world, again, 'own', [['a0', 1]]).ok).toBe(true);
    expect(world.sim.world.exists(b)).toBe(true);
  });
});

it('a chest never takes part in anything of the bag', () => {
  const world = worldOf();
  const player = at(world, 'a', [['bag:0', MACE]]);
  put(world, player, 'own', [['a0', 1]]);
  world.sim.step();
  for (const [type, payload] of [
    [INVENTORY_COMMANDS.destroy, { instanceId: 'a0' }],
    [INVENTORY_COMMANDS.equip, { instanceId: 'a0' }],
    [INVENTORY_COMMANDS.move, { from: 'chest:0', to: 'bag:0' }],
    [INVENTORY_COMMANDS.move, { from: 'bag:0', to: 'chest:0' }],
  ] as const) {
    expect(world.run(type, player, payload).ok, type).toBe(false);
  }
  expect(inside(world, player, 'own')).toHaveLength(1);
});
