/** V3 (docs/milestones/V3.md, ADR 0097): one step at a smith, what refuses it, what it changes, and what a lost answer may not do. */
import type { InventorySnapshot } from '@ronnage/shared';
import { describe, expect, it } from 'vitest';
import { runTicks, TEST_KEEPER_ID, TEST_TRADER_ID } from '../../testing';
import { eventsOf } from '../../testing/inventory-fixture';
import {
  placeDrop,
  tradeWorld,
  type TradeWorld,
  type TradeWorldOptions,
} from '../../testing/trade-fixture';
import { INVENTORY_COMMANDS, Inventory, inventoryOf } from '../inventory';
import { NPC_COMMANDS } from '../npc';
import { Player } from '../presence';
import { Position } from '../spatial';
import { CombatStats, Dead, Health } from '../vitals';
import { BUCKLES_COMMANDS } from './index';

const AT = { x: 57, z: 50 };
const PELT = 'item.trade_pelt';

/** 100 coins, five pelts in two stacks, a cap on the head. */
const purse = (over: Partial<InventorySnapshot> = {}): InventorySnapshot => ({
  revision: 1,
  currency: 100,
  items: [
    { slot: 'equip:head', itemId: 'item.trade_cap', qty: 1, instanceId: 'cap' },
    { slot: 'bag:0', itemId: PELT, qty: 2, instanceId: 'pelts-a' },
    { slot: 'bag:4', itemId: PELT, qty: 3, instanceId: 'pelts-b' },
  ],
  ...over,
});

function setup(options: TradeWorldOptions = {}, inventory = purse(), level = 5) {
  const world = tradeWorld({ buckles: { min_level: 5 }, ...options });
  const hero = world.spawn('char-a', AT, { inventory, level });
  const talk = (npcId = TEST_TRADER_ID) => world.run(NPC_COMMANDS.interact, hero, { npcId });
  const temper = (slot: string, step: number, total: number) =>
    world.run(BUCKLES_COMMANDS.temper, hero, { slot, step, total });
  return { world, hero, talk, temper };
}
const rejections = (world: TradeWorld) =>
  eventsOf(world.log, 'buckles.rejected').map(({ entity: _, ...why }) => why);

describe('one step of a buckle', () => {
  it('takes gold and grains and counts at once, with exactly one transaction', () => {
    const { world, hero, talk, temper } = setup();
    const stats = () => ({
      patk: world.sim.world.require(hero, CombatStats).patk,
      maxHp: world.sim.world.require(hero, Health).maxHp,
    });
    const before = stats();
    talk();
    expect(temper('head', 1, 10)).toEqual({ ok: true });
    // Nothing before the database has it.
    expect(inventoryOf(world.sim.world, hero)).toMatchObject({ currency: 100, revision: 1 });
    expect(inventoryOf(world.sim.world, hero)?.buckles).toBeUndefined();
    runTicks(world.sim, 1);
    expect(inventoryOf(world.sim.world, hero)).toMatchObject({
      currency: 90,
      revision: 2,
      buckles: { head: 1 },
    });
    expect(stats()).toEqual({ patk: before.patk + 1, maxHp: before.maxHp });
    expect(world.db.snapshotOf('char-a')?.buckles).toEqual({ head: 1 });
    expect(world.db.ledgerOf('char-a').filter((row) => row.mutationId > 0)).toMatchObject([
      { op: 'currency', currencyDelta: -10, reason: 'temper', sourceRef: 'buckle:head:1' },
      { op: 'qty', itemId: PELT, qtyDelta: -1, reason: 'temper', sourceRef: 'buckle:head:1' },
    ]);
    expect(eventsOf(world.log, 'inventory.buckles_changed')).toEqual([{ entity: hero }]);

    // Grains come out of two stacks, the last step adds health as well.
    temper('head', 2, 20);
    runTicks(world.sim, 1);
    const { items } = inventoryOf(world.sim.world, hero)!;
    expect([items['bag:0']?.qty, items['bag:4']?.qty]).toEqual([undefined, 2]);
    expect(rejections(world)).toEqual([]);
  });

  it('belongs to the place: other clothes, none at all and a new life of the character keep it', () => {
    const { world, hero, talk, temper } = setup();
    talk();
    temper('head', 1, 10);
    runTicks(world.sim, 1);
    const patk = world.sim.world.require(hero, CombatStats).patk;
    world.run(INVENTORY_COMMANDS.unequip, hero, { slot: 'head' });
    runTicks(world.sim, 1);
    expect(world.sim.world.require(hero, CombatStats).patk).toBe(patk);
    world.leave('char-a');
    const again = world.spawn('char-a', AT, {
      inventory: world.db.snapshotOf('char-a')!,
      level: 5,
    });
    expect(inventoryOf(world.sim.world, again)?.buckles).toEqual({ head: 1 });
    expect(world.sim.world.require(again, CombatStats).patk).toBe(patk);
  });

  it.each([
    ['a stranger to the talk', null, ['head', 1, 10], { reason: 'no_session' }],
    ['somebody else', TEST_KEEPER_ID, ['head', 1, 10], { reason: 'no_session' }],
    ['the second step first', TEST_TRADER_ID, ['head', 2, 20], { reason: 'not_next' }],
    ['an old price', TEST_TRADER_ID, ['head', 1, 9], { reason: 'price_changed' }],
    ['a place nobody has', TEST_TRADER_ID, ['tail', 1, 10], { reason: 'invalid', slot: null }],
    ['a broken number', TEST_TRADER_ID, ['head', 0.5, 10], { reason: 'invalid' }],
  ] as const)('refuses %s and takes nothing', (_, npcId, asked, why) => {
    const { world, hero, temper } = setup();
    if (npcId) {
      const at = npcId === TEST_KEEPER_ID ? { x: 50, z: 61 } : AT;
      world.sim.world.add(hero, Position, { ...at, heading: 0 });
      expect(world.run(NPC_COMMANDS.interact, hero, { npcId })).toEqual({ ok: true });
    }
    const [slot, step, total] = asked;
    expect(temper(slot, step, total)).toEqual({ ok: false, reason: why.reason });
    expect(rejections(world)).toEqual([{ slot: 'head', ...why }]);
    expect(eventsOf(world.log, 'inventory.mutation_requested')).toEqual([]);
  });

  it('says how much is missing, and from which level on', () => {
    const poor = setup({}, purse({ currency: 7 }));
    poor.talk();
    poor.temper('feet', 1, 10);
    const dear = [1, 2, 3].map(() => ({ gold: 10, grains: 7 }));
    const bare = setup({ buckles: { min_level: 5, steps: dear } });
    bare.talk();
    bare.temper('feet', 1, 10);
    const young = setup({}, purse(), 4);
    young.talk();
    young.temper('feet', 1, 10);
    expect([poor, bare, young].flatMap(({ world }) => rejections(world))).toEqual([
      { slot: 'feet', reason: 'not_enough_gold', missing: 3 },
      { slot: 'feet', reason: 'not_enough_grains', missing: 2 },
      { slot: 'feet', reason: 'level_too_low', level: 5 },
    ]);
  });

  it('the dead, bots, a second press and a hand full of loot', () => {
    const { world, hero, talk, temper } = setup({ delayTicks: 3 });
    talk();
    temper('head', 1, 10);
    // The first one is still on its way, the same press again finds the hands full, later the step is not the next one any more.
    expect(temper('head', 1, 10)).toEqual({ ok: false, reason: 'busy' });
    runTicks(world.sim, 4);
    expect(temper('head', 1, 10)).toEqual({ ok: false, reason: 'not_next' });
    world.sim.world.add(hero, Dead, { atMs: 0, killerId: null } as never);
    expect(temper('head', 2, 20)).toEqual({ ok: false, reason: 'dead' });
    world.sim.world.remove(hero, Dead);
    world.sim.world.add(hero, Player, { ...world.sim.world.require(hero, Player), bot: true });
    expect(temper('head', 2, 20)).toEqual({ ok: false, reason: 'invalid' });
    expect(world.db.snapshotOf('char-a')).toMatchObject({ currency: 90, buckles: { head: 1 } });
  });

  it('waits behind an automatic pickup instead of being refused', () => {
    const { world, hero, talk } = setup({ delayTicks: 2 });
    talk();
    placeDrop(world, AT);
    let asked = false;
    for (let i = 0; i < 12; i++) {
      world.sim.step();
      const busy = eventsOf(world.log, 'inventory.mutation_requested').length > 0;
      if (busy && !asked) {
        asked = true;
        const payload = { slot: 'legs', step: 1, total: 10 };
        world.sim.enqueue({ type: BUCKLES_COMMANDS.temper, actor: hero, payload });
      }
    }
    expect(asked).toBe(true);
    expect(rejections(world)).toEqual([]);
    expect(inventoryOf(world.sim.world, hero)).toMatchObject({
      currency: 90,
      buckles: { legs: 1 },
    });
  });
});

describe('the database', () => {
  it('a lost answer never pays twice: the view is read again and has the step', () => {
    const { world, hero, talk, temper } = setup();
    talk();
    world.db.loseNextAnswer();
    temper('head', 1, 10);
    runTicks(world.sim, 2);
    expect(rejections(world)).toEqual([{ slot: 'head', reason: 'failed' }]);
    expect(inventoryOf(world.sim.world, hero)).toMatchObject({
      currency: 90,
      buckles: { head: 1 },
    });
    expect(eventsOf(world.log, 'inventory.buckles_changed')).toHaveLength(1);
    expect(temper('head', 1, 10)).toEqual({ ok: false, reason: 'not_next' });
    expect(world.db.snapshotOf('char-a')?.currency).toBe(90);
  });

  it('an error that wrote nothing leaves everything and the same press works', () => {
    const { world, hero, talk, temper } = setup();
    talk();
    world.db.failNext('db_error');
    temper('head', 1, 10);
    runTicks(world.sim, 2);
    expect(inventoryOf(world.sim.world, hero)).toMatchObject({ currency: 100 });
    expect(eventsOf(world.log, 'inventory.buckles_changed')).toEqual([]);
    expect(temper('head', 1, 10)).toEqual({ ok: true });
  });

  it('chests read the bag again and keep the buckles', () => {
    const { world, hero, talk, temper } = setup({ chests: {} });
    talk();
    temper('head', 1, 10);
    runTicks(world.sim, 1);
    world.db.loseNextAnswer();
    world.run(NPC_COMMANDS.interact, hero, { npcId: TEST_TRADER_ID, open: 'chest' });
    runTicks(world.sim, 2);
    world.run('chest.put', hero, {
      npcId: TEST_TRADER_ID,
      chest: 'own',
      lines: [{ instanceId: 'pelts-b', qty: 1 }],
    });
    runTicks(world.sim, 3);
    expect(eventsOf(world.log, 'inventory.reloaded')).toHaveLength(1);
    expect(world.sim.world.require(hero, Inventory).buckles).toEqual({ head: 1 });
    expect(world.db.snapshotOf('char-a')?.buckles).toEqual({ head: 1 });
  });
});

describe('asleep', () => {
  it.each([[{ enabled: false }], [undefined]])(
    'nobody sells a step and stored ones add nothing (%o)',
    (buckles) => {
      const options: TradeWorldOptions = {
        buckles: { min_level: 5, ...buckles },
        ...(buckles
          ? {}
          : {
              tweak: (content) => ({
                ...content,
                balance: { ...content.balance, buckles: undefined },
              }),
            }),
      };
      const plain = setup(options);
      const { world, hero, talk, temper } = setup(options, purse({ buckles: { head: 3 } }));
      expect(world.sim.world.require(hero, CombatStats)).toEqual(
        plain.world.sim.world.require(plain.hero, CombatStats),
      );
      talk();
      expect(temper('head', 1, 10)).toEqual({ ok: false, reason: 'unavailable' });
      expect(eventsOf(world.log, 'inventory.mutation_requested')).toEqual([]);
    },
  );
});
