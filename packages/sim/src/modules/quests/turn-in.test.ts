/**
 * The hand-in (docs/milestones/M6.1.md §6 "Turn-in", §7.2, §7.3, §15): one transaction that takes the
 * goods, gives the reward and stores the completion; XP exactly once whatever the order of commit,
 * leaving and restore. Given the invented quests of `quest-fixture.ts` and the fake InventoryService.
 */
import type { InventorySnapshot } from '@ronnage/shared';
import { describe, expect, it } from 'vitest';
import type { EntityId, SimEvents, SimEventType } from '../../core';
import { contextOf, runTicks } from '../../testing';
import { eventsOf, testInventory } from '../../testing/inventory-fixture';
import {
  questWorld,
  TEST_KEEPER_ID,
  TEST_TRADER_ID,
  type QuestWorld,
  type QuestWorldOptions,
} from '../../testing/quest-world';
import { placeDrop } from '../../testing/trade-fixture';
import {
  bagCountOf,
  INVENTORY_COMMANDS,
  inventoryOf,
  planExchangeOn,
  requestMutation,
} from '../inventory';
import { lootCount } from '../loot';
import { MOVEMENT_COMMANDS } from '../movement';
import { npcSessionOf } from '../npc';
import { progressOf } from '../progression';
import { applyDamage } from '../vitals';
import { PendingTurnIn, questLogOf, QUESTS_COMMANDS } from './index';

const FETCH = 'quest.test_fetch';
const TALK = 'quest.test_talk';
const CAP = 'item.trade_cap';
const PELT = 'item.trade_pelt';
const COIN = 'currency.test_coin';
const row = (questId: string) => ({ questId, period: '', stage: 0, counts: {}, points: {} });
const events = <K extends SimEventType>(world: QuestWorld, type: K): SimEvents[K][] =>
  eventsOf(world.log, type);
const failures = (world: QuestWorld) =>
  events(world, 'quests.turn_in_failed').map(({ reason, slotsNeeded }) =>
    slotsNeeded === undefined ? reason : `${reason} ${slotsNeeded}`,
  );
const xpOf = (world: QuestWorld, entity: EntityId) =>
  progressOf(world.sim.world, world.sim.content, entity);
const pendingOf = (world: QuestWorld, entity: EntityId) =>
  world.sim.world.get(entity, PendingTurnIn);
/** Reward mutations asked for. */
const requests = (world: QuestWorld) =>
  events(world, 'inventory.mutation_requested').filter(
    ({ mutation }) => mutation.reason === 'quest_reward',
  );
/** A reload with what the fake DB holds (the room does this after a `conflict`). */
const reload = (world: QuestWorld, entity: EntityId, characterId = 'char-a') =>
  world.run(INVENTORY_COMMANDS.reload, null, {
    entity,
    snapshot: world.db.snapshotOf(characterId),
  });

/** `quest.test_fetch` runs and three pelts are in the bag. */
function fetching(options: QuestWorldOptions & { inventory?: InventorySnapshot } = {}): {
  world: QuestWorld;
  player: EntityId;
} {
  const { inventory = testInventory([['bag:0', PELT, 3]], 7), ...rest } = options;
  const world = questWorld(rest);
  const player = world.join('char-a', { inventory, rows: { active: [row(FETCH)] } });
  return { world, player };
}
const handIn = (world: QuestWorld, player: EntityId, choice = CAP) =>
  world.turnIn(player, FETCH, TEST_KEEPER_ID, choice);

describe('quests.turn_in', () => {
  it('refuses in the order of the contract', () => {
    const { world, player } = fetching();
    const turnIn = (payload: unknown, actor: EntityId | null = player) => {
      const result = world.run(QUESTS_COMMANDS.turnIn, actor, payload);
      return result.ok ? 'ok' : result.reason;
    };
    const fetch = { npcId: TEST_KEEPER_ID, questId: FETCH };
    expect(turnIn(fetch, null)).toBe('invalid');
    expect(turnIn({ ...fetch, choice: 5 })).toBe('invalid');
    expect(turnIn({ ...fetch, questId: 'quest.none' })).toBe('unknown_quest');
    expect(turnIn(fetch)).toBe('no_session');
    world.talk(player, TEST_TRADER_ID);
    expect(turnIn({ ...fetch, npcId: TEST_TRADER_ID })).toBe('wrong_npc');
    world.talk(player, TEST_KEEPER_ID);
    expect(turnIn({ ...fetch, questId: 'quest.test_herbs' })).toBe('not_active');
    world.accept(player, 'quest.test_herbs');
    expect(turnIn({ ...fetch, questId: 'quest.test_herbs' })).toBe('not_ready');
    expect(turnIn(fetch)).toBe('choice_required');
    expect(turnIn({ ...fetch, choice: PELT })).toBe('choice_invalid');
    world.db.setDelayTicks(20);
    expect(turnIn({ ...fetch, choice: CAP })).toBe('ok');
    expect(turnIn({ ...fetch, choice: CAP })).toBe('busy');
    expect(world.run(QUESTS_COMMANDS.abandon, player, { questId: FETCH })).toEqual({
      ok: false,
      reason: 'busy',
    });
    applyDamage(contextOf(world.sim), player, 100_000, null);
    expect(turnIn(fetch)).toBe('dead');
  });

  it('takes the goods and gives money, piece and XP in one transaction', () => {
    const { world, player } = fetching();
    expect(handIn(world, player)).toEqual({ ok: true });
    expect(requests(world)).toHaveLength(1);
    expect(requests(world)[0]!.mutation).toMatchObject({
      reason: 'quest_reward',
      sourceRef: `quest:${FETCH}`,
      quest: { questId: FETCH, period: '', xp: 50, sp: 4 },
      gained: [
        { itemId: COIN, qty: 30 },
        { itemId: CAP, qty: 1 },
      ],
      ops: [
        { op: 'remove', instanceId: 'inst-1', qty: 3 },
        // The freed place takes the reward.
        { op: 'create', itemId: CAP, qty: 1, slot: 'bag:0' },
        { op: 'currency', delta: 30 },
      ],
    });
    expect(xpOf(world, player)).toMatchObject({ xp: 0, sp: 0 });
    world.sim.step();
    expect(xpOf(world, player)).toMatchObject({ xp: 50, sp: 4 });
    const inventory = inventoryOf(world.sim.world, player)!;
    expect(inventory.currency).toBe(37);
    expect(Object.values(inventory.items).map((item) => item.itemId)).toEqual([CAP]);
    const log = questLogOf(world.sim.world, player)!;
    expect(log.active.has(FETCH)).toBe(false);
    expect(log.done.has(FETCH)).toBe(true);
    expect(pendingOf(world, player)).toBeUndefined();
    const own = world.log.filter((event) => event.type.startsWith('quests.'));
    const facts = {
      entity: player,
      characterId: 'char-a',
      questId: FETCH,
      period: '',
      xp: 50,
      sp: 4,
    };
    expect(own).toEqual([
      { type: 'quests.xp_granted', payload: facts },
      {
        type: 'quests.completed',
        payload: { ...facts, currency: 30, items: [{ itemId: CAP, qty: 1 }], next: null },
      },
    ]);
  });

  it('names the quest it opened, and takes the only piece without asking', () => {
    const world = questWorld({
      change: (content) => {
        content.quests!.quests[0]!.rewards.choice = [CAP];
        return content;
      },
    });
    const player = world.join('char-a');
    world.accept(player, TALK, TEST_TRADER_ID);
    world.talk(player, TEST_KEEPER_ID);
    expect(world.turnIn(player, TALK, TEST_TRADER_ID)).toEqual({ ok: true });
    world.sim.step();
    expect(events(world, 'quests.completed')).toMatchObject([
      {
        next: 'quest.test_hunt',
        items: [
          { itemId: 'item.trade_draught', qty: 2 },
          { itemId: CAP, qty: 1 },
        ],
      },
    ]);
    expect(world.accept(player, 'quest.test_hunt')).toEqual({ ok: true });
  });

  it('says how many places are missing and changes nothing', () => {
    const full = (pelts: number) =>
      testInventory([
        ['bag:0', PELT, pelts],
        ...[1, 2].map((n) => [`bag:${n}`, 'item.test_sword', 1] as const),
      ]);
    // The stack leaves its place: enough for one piece.
    const fits = fetching({ bagSlots: 3, inventory: full(3) });
    expect(handIn(fits.world, fits.player)).toEqual({ ok: true });
    runTicks(fits.world.sim, 2);
    expect(events(fits.world, 'quests.completed')).toHaveLength(1);

    const { world, player } = fetching({
      bagSlots: 3,
      inventory: full(4),
      change: (content) => {
        content.quests!.quests[2]!.rewards.items = [{ item: 'item.test_cap', qty: 2 }];
        return content;
      },
    });
    expect(handIn(world, player)).toEqual({ ok: true });
    expect(failures(world)).toEqual(['bag_full 3']);
    runTicks(world.sim, 5);
    expect(requests(world)).toEqual([]);
    expect(pendingOf(world, player)).toBeUndefined();
    expect(questLogOf(world.sim.world, player)!.active.has(FETCH)).toBe(true);
    expect(bagCountOf(world.sim.world, player)(PELT)).toBe(4);
  });

  it('two hand-ins in one tick: one runs, one is refused', () => {
    const { world, player } = fetching();
    world.talk(player, TEST_KEEPER_ID);
    const payload = { npcId: TEST_KEEPER_ID, questId: FETCH, choice: CAP };
    for (let i = 0; i < 2; i++) {
      world.sim.enqueue({ type: QUESTS_COMMANDS.turnIn, actor: player, payload });
    }
    expect(world.sim.step().commands.map(({ result }) => result)).toEqual([
      { ok: true },
      { ok: false, reason: 'busy' },
    ]);
    runTicks(world.sim, 5);
    expect(events(world, 'quests.completed')).toHaveLength(1);
    expect(requests(world)).toHaveLength(1);
  });

  it('walking away after the hand-in changes nothing', () => {
    const { world, player } = fetching();
    world.db.setDelayTicks(30);
    handIn(world, player);
    world.run(MOVEMENT_COMMANDS.moveTo, player, { x: 51, z: 90 });
    runTicks(world.sim, 40);
    expect(npcSessionOf(world.sim.world, player)).toBeUndefined();
    expect(events(world, 'quests.completed')).toHaveLength(1);
  });
});

describe('quests.process', () => {
  it('drops on the ground never keep the inventory busy', () => {
    const { world, player } = fetching();
    for (let i = 0; i < 10; i++) placeDrop(world, { x: 51, z: 51 + i / 10 });
    runTicks(world.sim, 1); // The first automatic claim runs.
    handIn(world, player);
    runTicks(world.sim, 4);
    expect(events(world, 'quests.completed')).toHaveLength(1);
    expect(lootCount(world.sim.world)).toBeGreaterThan(0);
  });

  /** Another change of the character is on its way to the DB for `delayTicks`. */
  const blocked = (
    delayTicks: number,
    ops: Parameters<typeof requestMutation>[2]['ops'] = [{ op: 'currency', delta: 1 }],
  ) => {
    const made = fetching();
    const { world, player } = made;
    world.talk(player, TEST_KEEPER_ID);
    world.db.setDelayTicks(delayTicks);
    requestMutation(contextOf(world.sim), player, { reason: 'gm_grant', ops });
    world.db.setDelayTicks(0);
    expect(handIn(world, player)).toEqual({ ok: true });
    return made;
  };

  it('waits for a running change, then gives up as busy', () => {
    const { world, player } = blocked(50);
    runTicks(world.sim, 29);
    expect(failures(world)).toEqual([]);
    runTicks(world.sim, 1);
    expect(failures(world)).toEqual(['busy']);
    runTicks(world.sim, 30);
    expect(handIn(world, player)).toEqual({ ok: true });
  });

  it('goes on as soon as the change settled', () => {
    const { world } = blocked(20);
    runTicks(world.sim, 22);
    expect(events(world, 'quests.completed')).toHaveLength(1);
  });

  it('checks again when its turn comes: goods gone, character dead, quest gone', () => {
    const sold = blocked(10, [{ op: 'remove', instanceId: 'inst-1', qty: 1 }]);
    runTicks(sold.world.sim, 15);
    expect(failures(sold.world)).toEqual(['missing_items']);

    const dead = blocked(10);
    applyDamage(contextOf(dead.world.sim), dead.player, 100_000, null);
    dead.world.sim.step();
    expect(failures(dead.world)).toEqual(['dead']);

    const gone = blocked(10);
    gone.world.restore(gone.player);
    runTicks(gone.world.sim, 15);
    expect(failures(gone.world)).toEqual(['not_ready']);
  });
});

describe('quests: the DB decides', () => {
  it('after a conflict it waits for the fresh view and tries once more', () => {
    const { world, player } = fetching();
    world.db.failNext('conflict');
    handIn(world, player);
    runTicks(world.sim, 5);
    // No second try against the stale view.
    expect(requests(world)).toHaveLength(1);
    expect(pendingOf(world, player)).toMatchObject({ retried: true, mutationId: null });
    reload(world, player);
    runTicks(world.sim, 2);
    expect(requests(world)).toHaveLength(2);
    expect(events(world, 'quests.completed')).toHaveLength(1);
    expect(failures(world)).toEqual([]);
  });

  it('a second conflict and no reload end it; the quest stays ready', () => {
    const twice = fetching();
    twice.world.db.failNext('conflict');
    handIn(twice.world, twice.player);
    twice.world.sim.step();
    twice.world.db.failNext('conflict');
    reload(twice.world, twice.player);
    runTicks(twice.world.sim, 2);
    expect(failures(twice.world)).toEqual(['failed']);

    const silent = fetching();
    silent.world.db.failNext('conflict');
    handIn(silent.world, silent.player);
    runTicks(silent.world.sim, 32);
    expect(failures(silent.world)).toEqual(['failed']);
  });

  it('a DB error may have lost the answer: refused, and the log closes until it was read again', () => {
    const { world, player } = fetching();
    world.db.failNext('db_error');
    handIn(world, player);
    world.sim.step();
    expect(failures(world)).toEqual(['failed']);
    expect(events(world, 'quests.resync')).toEqual([{ entity: player }]);
    expect(pendingOf(world, player)).toBeUndefined();
    expect(handIn(world, player)).toEqual({ ok: false, reason: 'unavailable' });
    // Nothing was committed: the rows still have it running, and the next hand-in pays.
    world.restore(player, {
      active: [{ questId: FETCH, period: '', stage: 0, counts: {}, points: {} }],
    });
    expect(xpOf(world, player)).toMatchObject({ xp: 0 });
    expect(handIn(world, player)).toEqual({ ok: true });
    world.sim.step();
    expect(events(world, 'quests.completed')).toHaveLength(1);
  });

  it('already claimed: the log closes until the rows were read again, then the XP comes once', () => {
    const { world, player } = fetching();
    world.db.failNext('already_claimed');
    handIn(world, player);
    world.sim.step();
    expect(events(world, 'quests.resync')).toEqual([{ entity: player }]);
    expect(questLogOf(world.sim.world, player)!.unknown).toBe(true);
    expect(handIn(world, player)).toEqual({ ok: false, reason: 'unavailable' });
    const unpaid = [{ questId: FETCH, period: '', xp: 50, sp: 4 }];
    world.restore(player, { done: [FETCH], unpaid });
    expect(events(world, 'quests.completed')).toMatchObject([
      { questId: FETCH, xp: 50, currency: 0, items: [] },
    ]);
    world.restore(player, { done: [FETCH], unpaid });
    expect(xpOf(world, player)).toMatchObject({ xp: 50 });
    expect(events(world, 'quests.xp_granted')).toHaveLength(1);
  });

  it('a commit the sim could not apply still finishes the quest', () => {
    const { world, player } = fetching();
    world.db.setDelayTicks(3);
    handIn(world, player);
    // The view moved on without the sim's doing.
    const inventory = inventoryOf(world.sim.world, player)!;
    inventory.revision += 1;
    runTicks(world.sim, 5);
    expect(events(world, 'inventory.committed').map(({ applied }) => applied)).toEqual([false]);
    expect(events(world, 'quests.completed')).toMatchObject([{ questId: FETCH, currency: 30 }]);
    expect(xpOf(world, player)).toMatchObject({ xp: 50 });
  });

  it('a commit after the character left pays nobody; the next restore does, once', () => {
    const { world, player } = fetching();
    world.db.setDelayTicks(5);
    handIn(world, player);
    world.leave('char-a');
    const again = world.spawn('char-a', { x: 51, z: 51 });
    runTicks(world.sim, 6);
    expect(events(world, 'quests.xp_granted')).toEqual([]);
    world.restore(again, {
      done: [FETCH],
      unpaid: [{ questId: FETCH, period: '', xp: 50, sp: 4 }],
    });
    expect(xpOf(world, again)).toMatchObject({ xp: 50, sp: 4 });
    expect(events(world, 'quests.xp_granted')).toHaveLength(1);
  });

  it('a restore that read the done row before its commit reached the sim does not pay twice', () => {
    const { world, player } = fetching();
    handIn(world, player); // The commit waits in the queue...
    const unpaid = [{ questId: FETCH, period: '', xp: 50, sp: 4 }];
    world.restore(player, { done: [FETCH], unpaid }); // ...in front of the restore.
    expect(xpOf(world, player)).toMatchObject({ xp: 50 });
    // And the other way round: the restore pays, the late commit does not.
    const late = fetching();
    late.world.db.setDelayTicks(3);
    handIn(late.world, late.player);
    late.world.restore(late.player, { done: [FETCH], unpaid });
    runTicks(late.world.sim, 5);
    expect(xpOf(late.world, late.player)).toMatchObject({ xp: 50 });
    expect(events(late.world, 'quests.completed')).toHaveLength(1);
    expect(pendingOf(late.world, late.player)).toBeUndefined();
  });

  it('a restore between request and commit keeps the hand-in running', () => {
    const { world, player } = fetching();
    world.db.setDelayTicks(5);
    handIn(world, player);
    world.restore(player, { active: [row(FETCH)] });
    expect(pendingOf(world, player)?.mutationId).not.toBeNull();
    runTicks(world.sim, 6);
    expect(events(world, 'quests.completed')).toHaveLength(1);
    expect(questLogOf(world.sim.world, player)!.active.size).toBe(0);
  });

  it('at the level cap the completion still counts and is still marked', () => {
    const { world, player } = fetching();
    const cap = world.sim.content.balance.xp_curve.max_level;
    const master = world.join('char-b', {
      level: cap,
      inventory: testInventory([['bag:0', PELT, 3]]),
      rows: { active: [row(FETCH)] },
    });
    expect(player).not.toBe(master);
    handIn(world, master);
    world.sim.step();
    expect(xpOf(world, master)).toMatchObject({ level: cap, xp: 0 });
    expect(events(world, 'quests.xp_granted')).toMatchObject([{ entity: master }]);
  });
});

describe('inventory: planExchange', () => {
  const { sim } = questWorld({ bagSlots: 4 });
  const bag = (rows: Parameters<typeof testInventory>[0], currency = 0) => {
    const { items } = testInventory(rows, currency);
    return { currency, items: Object.fromEntries(items.map((item) => [item.slot, item])) };
  };
  const plan = (
    inventory: ReturnType<typeof bag>,
    take: [string, number][],
    give: [string, number][],
  ) => {
    const amounts = (list: [string, number][]) => list.map(([itemId, qty]) => ({ itemId, qty }));
    return planExchangeOn(sim.content, inventory, amounts(take), amounts(give));
  };

  it('empties the lowest place first and never touches worn pieces', () => {
    const inventory = bag([
      ['bag:2', PELT, 5],
      ['bag:1', PELT, 2],
      ['equip:head', CAP],
    ]);
    expect(plan(inventory, [[PELT, 4]], [])).toEqual({
      ok: true,
      ops: [
        { op: 'remove', instanceId: 'inst-2', qty: 2 },
        { op: 'remove', instanceId: 'inst-1', qty: 2 },
      ],
    });
    expect(plan(inventory, [[CAP, 1]], [])).toEqual({ ok: false, reason: 'missing_items' });
    expect(
      plan(
        inventory,
        [
          [PELT, 4],
          [PELT, 4],
        ],
        [],
      ),
    ).toEqual({
      ok: false,
      reason: 'missing_items',
    });
  });

  it('tops up what is left of a stack', () => {
    expect(plan(bag([['bag:0', PELT, 5]]), [[PELT, 3]], [[PELT, 1]])).toEqual({
      ok: true,
      ops: [
        { op: 'remove', instanceId: 'inst-1', qty: 3 },
        { op: 'add', instanceId: 'inst-1', qty: 1 },
      ],
    });
  });

  it('counts the missing places exactly', () => {
    const full = bag([
      ['bag:0', PELT, 3],
      ['bag:1', CAP],
      ['bag:2', CAP],
      ['bag:3', CAP],
    ]);
    expect(plan(full, [], [[CAP, 1]])).toEqual({ ok: false, reason: 'bag_full', slotsNeeded: 1 });
    expect(
      plan(
        full,
        [[PELT, 3]],
        [
          [CAP, 3],
          ['item.trade_draught', 2],
        ],
      ),
    ).toEqual({
      ok: false,
      reason: 'bag_full',
      slotsNeeded: 3,
    });
    expect(plan(full, [[PELT, 3]], [[CAP, 1]]).ok).toBe(true);
  });

  it('refuses nonsense', () => {
    const invalid = { ok: false, reason: 'invalid' };
    expect(plan(bag([]), [], [])).toEqual(invalid);
    expect(plan(bag([]), [[PELT, 0]], [])).toEqual(invalid);
    expect(plan(bag([]), [], [['item.unknown', 1]])).toEqual(invalid);
    expect(plan(bag([]), [], [[PELT, 1.5]])).toEqual(invalid);
    expect(plan(bag([], Number.MAX_SAFE_INTEGER), [], [[COIN, 1]])).toEqual(invalid);
  });
});
