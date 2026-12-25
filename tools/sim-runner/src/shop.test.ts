/**
 * Tests of the sim-runner scenario `shop` and its invariants (docs/milestones/M6.md §15). Test content
 * only: the open zone with the two people of the sim fixture and a few wolves with a drop table.
 */
import type { ContentBundle } from '@ronnage/content-schema';
import {
  findPlayerEntity,
  GAME_MODULES,
  Inventory,
  NpcSession,
  Position,
  PRESENCE_COMMANDS,
  type EntityId,
  type EmittedEvent,
  type InventoryMutation,
  type TickReport,
} from '@ronnage/sim';
import {
  autoCommitInventory,
  createTestMob,
  createTestSimulation,
  TEST_TRADER_ID,
  TEST_WALK_STOPS,
  TEST_WALKER_ID,
  withTestPeople,
  withTestWalker,
} from '@ronnage/sim/testing';
import { describe, expect, it } from 'vitest';
import { DEFAULT_INVARIANTS, runSimulation } from './index';
import { createShopInvariants } from './shop-invariants';
import { createShopScenario, evaluateShop, formatShopStats } from './shop-scenario';
import type { ShopStats } from './scenario';
import { OPEN_ZONE, TEST_CLASS, testContent } from './testing';

function shopContent(): ContentBundle {
  const wolf = createTestMob({
    id: 'mob.test_wolf',
    stats: { hp: 12, patk: 4, pdef: 0 },
    ai: { type: 'passive', aggro_range: 0 },
    respawnS: 3,
    dropTable: 'drop.test_wolf',
  });
  const base = testContent();
  return withTestPeople(
    {
      ...base,
      mobs: { [wolf.id]: wolf },
      drop_tables: {
        'drop.test_wolf': {
          id: 'drop.test_wolf',
          currency: { min: 1, max: 4, chance: 1 },
          groups: [{ chance: 1, items: [{ item: 'item.trade_pelt', min: 1, max: 2, weight: 1 }] }],
        },
      },
      zones: {
        [OPEN_ZONE.id]: {
          ...OPEN_ZONE,
          spawns: [{ mob: wolf.id, count: 6, center: { x: 90, z: 60 }, radius: 6 }],
        },
      },
    },
    OPEN_ZONE.id,
  );
}

function runShop(ticks: number, content = shopContent()) {
  const scenario = createShopScenario({ content, seed: 42, walkers: 6 });
  const result = runSimulation({
    ticks,
    seed: 42,
    tickMs: 100,
    content,
    modules: GAME_MODULES,
    invariants: [...DEFAULT_INVARIANTS, ...scenario.invariants],
    beforeTick: (sim, tick) => scenario.beforeTick(sim, tick),
    afterTick: (sim, report) => scenario.afterTick(sim, report),
  });
  return { result, summary: scenario.summary() };
}

describe('scenario shop', () => {
  it('hunts, sells, buys, takes back once and comes back after a lost connection', () => {
    const { result, summary } = runShop(1500);
    expect(result.violations).toEqual([]);
    const shop = summary.shop as ShopStats;
    expect(summary).toMatchObject({ scenario: 'shop', spawned: 6, spawnFailures: {} });
    expect(shop.kills).toBeGreaterThan(0);
    expect(shop.returns).toBeGreaterThan(0);
    expect(shop.equips).toBeGreaterThan(0);
    // The second click of every double buy-back.
    expect(shop.rejected['busy']).toBeGreaterThanOrEqual(shop.trades.buyback);
    expect(shop.closed['left']).toBeGreaterThan(0);
    expect(shop.closed['ended']).toBeGreaterThan(0);
    expect(evaluateShop(shop)).toEqual([]);
    expect(formatShopStats(shop)).toMatch(/shops opened 1\/1, talks \d+, bought \d+, sold \d+/);
  });

  it('with somebody on the road (M6.5) trades as before: who walks is nobody’s home shop', () => {
    const { result, summary } = runShop(600, withTestWalker(shopContent(), OPEN_ZONE.id));
    expect(result.violations).toEqual([]);
    expect((summary.shop as ShopStats).shops).toBe(1);
  });

  it('is deterministic (same digest for the same seed)', () => {
    expect(runShop(500).result.digest).toBe(runShop(500).result.digest);
  });

  it('fails a run without trades, with a closed shop or with failed transactions', () => {
    const { summary } = runShop(1);
    const nothing = summary.shop as ShopStats;
    expect(evaluateShop(nothing)).toHaveLength(4);
    expect(
      evaluateShop({
        ...nothing,
        shopsOpened: 1,
        trades: { buy: 1, sell: 1, buyback: 1 },
        rejected: { failed: 2, busy: 9 },
      }),
    ).toEqual(['2 trades failed in the DB']);
  });
});

describe('createShopInvariants', () => {
  const REPORT: TickReport = { tick: 1, nowMs: 100, commands: [], events: [] };

  function setup(content = shopContent()) {
    const sim = createTestSimulation({ modules: GAME_MODULES, content });
    const db = autoCommitInventory(sim);
    const invariants = createShopInvariants(content, { get: () => db });
    sim.enqueue({
      type: PRESENCE_COMMANDS.spawn,
      actor: null,
      payload: {
        characterId: 'char-a',
        name: 'char-a',
        classId: TEST_CLASS.id,
        zoneId: OPEN_ZONE.id,
        position: { x: 57, z: 50, heading: 0 },
      },
    });
    sim.step();
    const check = (id: string, events: EmittedEvent[] = []): string | null => {
      const invariant = invariants.find((candidate) => candidate.id === id);
      if (!invariant) throw new Error(id);
      return invariant.check(sim, { ...REPORT, events });
    };
    return { sim, check, entity: findPlayerEntity(sim.world, 'char-a') as EntityId };
  }

  it('money_never_negative catches a negative purse', () => {
    const { sim, check, entity } = setup();
    expect(check('money_never_negative')).toBeNull();
    const view = sim.world.require(entity, Inventory);
    sim.world.add(entity, Inventory, { ...view, currency: -1 });
    expect(check('money_never_negative')).toMatch(/char-a: -1/);
  });

  it('session_in_range catches a conversation from afar', () => {
    const { sim, check, entity } = setup();
    sim.world.add(entity, NpcSession, { npcId: TEST_TRADER_ID, node: 'first', shop: true });
    expect(check('session_in_range')).toBeNull();
    sim.world.add(entity, Position, { x: 51, z: 50, heading: 0 });
    expect(check('session_in_range')).toMatch(/7\.00 m from npc\.test_trader/);
  });

  it('session_in_range measures to where somebody who walks is now', () => {
    const { sim, check, entity } = setup(withTestWalker(shopContent(), OPEN_ZONE.id));
    const { west } = TEST_WALK_STOPS;
    sim.world.add(entity, Position, { x: west.x, z: west.z + 2, heading: 0 });
    sim.world.add(entity, NpcSession, { npcId: TEST_WALKER_ID, node: 'home', shop: false });
    expect(check('session_in_range')).toBeNull();
    // A quarter of the way to the other stop: she left at 0:10, nobody holds her.
    sim.world.remove(entity, NpcSession);
    for (let i = 0; i < 175; i++) sim.step();
    sim.world.add(entity, NpcSession, { npcId: TEST_WALKER_ID, node: 'road', shop: false });
    expect(check('session_in_range')).toMatch(/15\.\d\d m from npc\.test_carter/);
  });

  it('buyback_once catches a second, a foreign and a mispriced buy-back', () => {
    const commit = (partial: Partial<InventoryMutation>): EmittedEvent => ({
      type: 'inventory.committed',
      payload: {
        mutation: {
          mutationId: 9,
          entity: 1,
          characterId: 'char-a',
          reason: 'shop_buyback',
          expectedRevision: 1,
          ops: [{ op: 'currency', delta: -12 }],
          gained: [{ itemId: 'item.trade_pelt', qty: 2 }],
          shop: { kind: 'buyback', shopId: 'shop.test_goods', entryId: '1-0' },
          ...partial,
        },
        entity: 1,
        applied: true,
        revision: 2,
        changed: [],
        currency: 0,
      },
    });
    const sale = commit({
      mutationId: 1,
      shop: {
        kind: 'sell',
        shopId: 'shop.test_goods',
        lines: [{ itemId: 'item.trade_pelt', qty: 2, price: 12 }],
      },
    });
    const { check } = setup();
    expect(check('buyback_once', [sale, commit({})])).toBeNull();
    expect(check('buyback_once', [commit({})])).toMatch(/1-0 twice/);
    const other = setup();
    expect(other.check('buyback_once', [commit({})])).toMatch(/unknown 1-0/);
    expect(other.check('buyback_once', [sale, commit({ characterId: 'char-b' })])).toMatch(
      /char-b took back unknown/,
    );
    const cheap = setup();
    expect(
      cheap.check('buyback_once', [sale, commit({ ops: [{ op: 'currency', delta: -1 }] })]),
    ).toMatch(/for 1$/);
  });
});
