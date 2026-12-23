/**
 * M6.1 quests over a real connection (docs/milestones/M6.1.md §7.4, §7.5, §8, §15): the messages, what
 * is written when, contracts and their day, a log that cannot be read, linger, takeover, drain. The
 * "exactly once" cases have their own file, zone-room-quests-once.test.ts.
 */
import type { QuestRejectedMessage, QuestUseStateMessage, SelfMessage } from '@ronnage/protocol';
import { contractsOfDay } from '@ronnage/shared';
import { CombatClock } from '@ronnage/sim';
import pino from 'pino';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { questDay } from '../src/characters/quest-day';
import {
  accept,
  ask,
  completions,
  createQuestDb,
  DRAUGHT,
  enter,
  enterOpen,
  expectVerified,
  FETCH,
  HERBS,
  HUNT,
  KEEPER,
  kill,
  lastLog,
  newQuester,
  PELT,
  QUEST_CONTENT,
  readyTalk,
  rejections,
  simOf,
  startQuestServer,
  TALK,
  talkTo,
  TRADER,
  turnInTalk,
  updates,
  type QuestDb,
  type Quester,
} from './support-quests';
import {
  counterValue,
  eventually,
  FakeMaintenanceMonitor,
  leftWith,
  type RoomHarness,
} from './support-room';

let db: QuestDb;
let harness: RoomHarness;

beforeEach(() => {
  db = createQuestDb();
});
afterEach(async () => {
  vi.restoreAllMocks();
  await harness.colyseus.shutdown();
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const storedRow = (a: Quester, questId: string) =>
  db.store.active.get(a.character.id)?.get(questId);
const metrics = () => harness.deps.metrics.quests;
const refuse = (a: Quester, message: string, payload: unknown) =>
  ask<QuestRejectedMessage>(a, message, payload, 'quest_rejected');

describe('quest messages', () => {
  it('sends one open log after `self`, then changes, the refusals and the completion', async () => {
    harness = await startQuestServer(db);
    const a = await enterOpen(harness, await newQuester(db, { pelts: 3 }));
    const today = questDay(Date.now(), QUEST_CONTENT.quests!.rules.daily);
    expect(a.log.all('quest_log')).toHaveLength(1);
    expect(a.quests).toMatchObject({
      available: true,
      day: today.day,
      acceptedToday: 0,
      active: [],
      done: [],
      doneToday: [],
    });
    expect(a.quests.resetInS).toBeGreaterThan(0);
    expect(a.quests.resetInS).toBeLessThanOrEqual(25 * 3600);

    expect(await refuse(a, 'quest_accept', { npcId: TRADER, questId: TALK })).toEqual({
      action: 'accept',
      questId: TALK,
      reason: 'no_session',
      i18nKey: 'error.quest_no_session',
    });
    expect(await accept(a, TRADER, TALK)).toEqual({
      change: 'accepted',
      questId: TALK,
      entry: { questId: TALK, period: '', stage: 0, counts: {} },
    });
    expect(await refuse(a, 'quest_accept', { npcId: TRADER, questId: TALK })).toMatchObject({
      reason: 'already_active',
    });
    await talkTo(a, KEEPER);
    await eventually(() =>
      expect(updates(a).at(-1)).toEqual({
        change: 'progress',
        questId: TALK,
        entry: { questId: TALK, period: '', stage: 0, counts: { a: 1 } },
      }),
    );
    expect(await refuse(a, 'quest_turn_in', { npcId: KEEPER, questId: TALK })).toMatchObject({
      action: 'turn_in',
      reason: 'wrong_npc',
    });
    // The level the text of `level_too_low` asks for.
    const later = { npcId: KEEPER, questId: 'quest.test_later' };
    expect(await refuse(a, 'quest_accept', later)).toMatchObject({
      reason: 'level_too_low',
      params: { level: 9 },
    });
    await talkTo(a, TRADER);
    await turnInTalk(a);
    // The bag first, then the completion; no `quest_update` for the finished quest.
    const types = a.log.messages.map((m) => m.type);
    expect(types.lastIndexOf('inventory_delta')).toBeLessThan(types.indexOf('quest_completed'));
    expect(types.lastIndexOf('quest_update')).toBeLessThan(types.indexOf('quest_completed'));

    // Goods and a picked reward.
    await accept(a, KEEPER, FETCH);
    const handIn = { npcId: KEEPER, questId: FETCH };
    expect(await refuse(a, 'quest_turn_in', handIn)).toMatchObject({ reason: 'choice_required' });
    await sleep(600); // quest_turn_in: 2 per second
    const done = await ask<{ items: unknown }>(
      a,
      'quest_turn_in',
      { ...handIn, choice: 'item.trade_cap' },
      'quest_completed',
    );
    expect(done.items).toEqual([{ itemId: 'item.trade_cap', qty: 1 }]);
    const held = db.inventory.snapshotOf(a.character.id)!;
    expect(held.items.map((item) => item.itemId).sort()).toEqual(['item.trade_cap', DRAUGHT]);
    expect(held.currency).toBe(1 + 5 + 30);
    expectVerified(db, a.character.id);

    expect(await counterValue(metrics().accepted, { category: 'main' })).toBe(1);
    expect(await counterValue(metrics().accepted, { category: 'side' })).toBe(1);
    expect(await counterValue(metrics().completed)).toBe(2);
    expect(await counterValue(metrics().mainQuest, { quest: TALK })).toBe(1);
    expect(await counterValue(metrics().xp)).toBe(90);
    expect(await counterValue(metrics().xpRepaid)).toBe(0);
    expect(await counterValue(metrics().rejected, { action: 'accept', reason: 'no_session' })).toBe(
      1,
    );
  });

  it('a full bag refuses with the places missing, the quest stays ready', async () => {
    harness = await startQuestServer(db);
    const character = await newQuester(db);
    const slots = QUEST_CONTENT.balance.inventory.slots;
    const filled = await db.inventory.apply({
      characterId: character.id,
      reason: 'gm_grant',
      expectedRevision: 1,
      ops: Array.from({ length: slots }, (_, n) => ({
        op: 'create' as const,
        itemId: 'item.trade_cap',
        qty: 1,
        slot: `bag:${n}` as const,
      })),
    });
    expect(filled.ok).toBe(true);
    const a = await enterOpen(harness, character);
    await readyTalk(a);
    expect(await refuse(a, 'quest_turn_in', { npcId: TRADER, questId: TALK })).toEqual({
      action: 'turn_in',
      questId: TALK,
      reason: 'bag_full',
      i18nKey: 'error.quest_bag_full',
      params: { slots: 1 },
    });
    const victim = db.inventory.snapshotOf(character.id)!.items[0]!;
    await ask(a, 'item_destroy', { instanceId: victim.instanceId }, 'inventory_delta');
    await turnInTalk(a);
    expectVerified(db, character.id);
  });

  it('an object: channel, a step interrupts it, the used point is stored', async () => {
    harness = await startQuestServer(db);
    const character = db.characters.add({ name: 'Bylinar', x: 44, z: 51 });
    await db.quests.saveActive(character.id, {
      insert: [{ questId: HERBS, period: '', stage: 0, counts: {}, points: {} }],
    });
    const a = await enterOpen(harness, character);
    expect(a.quests.active).toEqual([{ questId: HERBS, period: '', stage: 0, counts: {} }]);
    const use = () =>
      ask<QuestUseStateMessage>(a, 'quest_use', { objectId: 'test_herb' }, 'quest_use_state');
    expect(await use()).toEqual({ objectId: 'test_herb', castMs: 2000, remainingMs: 2000 });
    const state = a.log.next<QuestUseStateMessage>('quest_use_state', 2);
    a.room.send('move_to', { x: 44, z: 52, seq: 1 });
    expect(await state).toMatchObject({ objectId: null, reason: 'moved' });
    await sleep(700);
    await use();
    const end = await a.log.next<QuestUseStateMessage>('quest_use_state', 4, 4000);
    expect(end).toMatchObject({ objectId: null, reason: 'done' });
    await eventually(() =>
      expect(updates(a).at(-1)?.entry).toMatchObject({ counts: { a: 1 }, points: { a: [0] } }),
    );
    await a.room.leave();
    await eventually(() =>
      expect(storedRow(a, HERBS)).toMatchObject({ counts: { a: 1 }, points: { a: [0] } }),
    );
  });

  it('takeover: the entity keeps its log, a running channel ends', async () => {
    harness = await startQuestServer(db);
    const character = db.characters.add({ name: 'Dvojnik', x: 44, z: 51 });
    await db.quests.saveActive(character.id, {
      insert: [{ questId: HERBS, period: '', stage: 0, counts: {}, points: {} }],
    });
    const a = await enterOpen(harness, character);
    await ask(a, 'quest_use', { objectId: 'test_herb' }, 'quest_use_state');
    const b = await enter(harness, character);
    expect(await b.log.next('quest_log')).toMatchObject({ available: true });
    expect(await b.log.next('quest_use_state')).toMatchObject({ objectId: 'test_herb' });
    expect(await b.log.next('quest_use_state', 2)).toMatchObject({ reason: 'cancelled' });
  });

  it('a content without quests: no log, every message is refused', async () => {
    const { quests: _, ...content } = QUEST_CONTENT;
    harness = await startQuestServer(db, { content });
    const a = await enter(harness, await newQuester(db));
    await talkTo(a, TRADER);
    expect(await refuse(a, 'quest_accept', { npcId: TRADER, questId: TALK })).toMatchObject({
      reason: 'unavailable',
    });
    expect(a.log.all('quest_log')).toEqual([]);
  });
});

describe('writing progress', () => {
  it('accept and stage at once, counters later, abandon deletes', async () => {
    harness = await startQuestServer(db);
    const a = await enterOpen(harness, await newQuester(db, { level: 5 }));
    await accept(a, KEEPER, HUNT);
    await eventually(() => expect(storedRow(a, HUNT)).toMatchObject({ stage: 0, counts: {} }));
    kill(harness, a);
    await eventually(() => expect(updates(a).at(-1)?.change).toBe('progress'));
    await sleep(300);
    expect(storedRow(a, HUNT)?.counts).toEqual({});
    await eventually(() => expect(storedRow(a, HUNT)?.counts).toEqual({ a: 1 }), 7000);
    kill(harness, a);
    await eventually(() => expect(updates(a).at(-1)).toMatchObject({ change: 'stage' }));
    await eventually(() => expect(storedRow(a, HUNT)).toMatchObject({ stage: 1 }), 1000);
    a.room.send('quest_abandon', { questId: HUNT });
    await eventually(() =>
      expect(updates(a).at(-1)).toEqual({ change: 'abandoned', questId: HUNT, entry: null }),
    );
    await eventually(() => expect(storedRow(a, HUNT)).toBeUndefined());
  }, 15_000);

  it('a slow counter write delays no change of the bag, and revives nothing', async () => {
    harness = await startQuestServer(db, { autosaveIntervalS: 0.3 });
    const a = await enterOpen(harness, await newQuester(db));
    await accept(a, TRADER, TALK);
    await eventually(() => expect(storedRow(a, TALK)).toBeDefined());
    const save = db.quests.saveActive.bind(db.quests);
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const started = vi.fn();
    db.quests.saveActive = async (...args) => {
      started(args[1]);
      await gate;
      return save(...args);
    };
    await talkTo(a, KEEPER); // the talk counts: a bare counter, written by the autosave
    await eventually(() => expect(started).toHaveBeenCalledTimes(1));
    expect(started.mock.calls[0]?.[0]).toMatchObject({ insert: [], update: [{ questId: TALK }] });
    await talkTo(a, TRADER);
    // The hand-in commits while that write still hangs.
    await turnInTalk(a);
    expect(storedRow(a, TALK)).toBeUndefined();
    release();
    await sleep(200);
    expect(storedRow(a, TALK)).toBeUndefined();
    expectVerified(db, a.character.id);
  });

  it('a failed write is kept, merged into a later log and stored by the autosave', async () => {
    harness = await startQuestServer(db, { autosaveIntervalS: 0.4 });
    const a = await enterOpen(harness, await newQuester(db, { level: 5 }));
    db.quests.failSaves = true;
    await accept(a, KEEPER, HUNT);
    kill(harness, a);
    await eventually(() => expect(updates(a).at(-1)?.entry?.counts).toEqual({ a: 1 }));
    await a.room.leave();
    const b = await enterOpen(harness, a.character);
    expect(b.quests.active).toMatchObject([{ questId: HUNT, counts: { a: 1 } }]);
    expect(storedRow(a, HUNT)).toBeUndefined();
    db.quests.failSaves = false;
    await eventually(() => expect(storedRow(a, HUNT)?.counts).toEqual({ a: 1 }));
    expect(await counterValue(metrics().storeErrors, { op: 'save' })).toBeGreaterThan(0);
  });

  it('a log that cannot be read stays closed until a later load succeeds', async () => {
    harness = await startQuestServer(db, { autosaveIntervalS: 0.5 });
    db.quests.failLoads = true;
    const character = await newQuester(db);
    await db.quests.saveActive(character.id, {
      insert: [{ questId: TALK, period: '', stage: 0, counts: {}, points: {} }],
    });
    const a = await enter(harness, character);
    expect(await a.log.next('quest_log')).toMatchObject({ available: false, active: [] });
    await talkTo(a, TRADER);
    expect(await refuse(a, 'quest_accept', { npcId: TRADER, questId: TALK })).toMatchObject({
      reason: 'unavailable',
      i18nKey: 'error.quest_unavailable',
    });
    db.quests.failLoads = false;
    await eventually(() => expect(lastLog(a)?.available).toBe(true));
    expect(lastLog(a)?.active).toMatchObject([{ questId: TALK }]);
    expect(await counterValue(metrics().storeErrors, { op: 'load' })).toBeGreaterThan(0);
  });

  it('a quest that left the content: not in the log, its row stays, one log line', async () => {
    type Line = { questIds?: string[] };
    const lines: Line[] = [];
    const logger = pino(
      { level: 'warn' },
      { write: (line: string) => lines.push(JSON.parse(line) as Line) },
    );
    harness = await startQuestServer(db, { logger });
    for (const name of ['first', 'second']) {
      const character = await newQuester(db);
      await db.quests.saveActive(character.id, {
        insert: [
          { questId: 'quest.old_story', period: '', stage: 2, counts: { a: 1 }, points: {} },
          { questId: TALK, period: '', stage: 0, counts: {}, points: {} },
        ],
      });
      const a = await enterOpen(harness, character);
      expect(
        a.quests.active.map((entry) => entry.questId),
        name,
      ).toEqual([TALK]);
      expect(storedRow(a, 'quest.old_story')?.counts).toEqual({ a: 1 });
    }
    const unknown = lines.filter((line) => line.questIds);
    expect(unknown.map((line) => line.questIds)).toEqual([['quest.old_story']]);
  });

  it('a combat logout writes at once, the lingering character keeps its log', async () => {
    harness = await startQuestServer(db);
    const a = await enterOpen(harness, await newQuester(db, { level: 5 }));
    await accept(a, KEEPER, HUNT);
    kill(harness, a);
    await eventually(() => expect(updates(a).at(-1)?.entry?.counts).toEqual({ a: 1 }));
    // Hit just now: closing the socket starts the linger.
    const { world, clock } = simOf(harness, a);
    world.add(a.entity, CombatClock, { lastMs: clock.nowMs });
    await a.room.leave();
    await eventually(() => expect(storedRow(a, HUNT)?.counts).toEqual({ a: 1 }));
    const b = await enterOpen(harness, a.character);
    expect(b.entity).toBe(a.entity);
    expect(b.quests.active).toMatchObject([{ questId: HUNT, counts: { a: 1 } }]);
  });

  it('a maintenance drain stores the counters before it closes the connections', async () => {
    const monitor = new FakeMaintenanceMonitor();
    harness = await startQuestServer(db, { maintenance: monitor, maintenanceDrainTimeoutS: 5 });
    const a = await enterOpen(harness, await newQuester(db, { level: 5 }));
    await accept(a, KEEPER, HUNT);
    await eventually(() => expect(storedRow(a, HUNT)).toBeDefined());
    const save = db.quests.saveActive.bind(db.quests);
    db.quests.saveActive = async (...args) => {
      await sleep(300);
      return save(...args);
    };
    kill(harness, a);
    await eventually(() => expect(updates(a).at(-1)?.entry?.counts).toEqual({ a: 1 }));
    const closed = leftWith(a.room);
    monitor.open(Date.now() - 1);
    await closed;
    expect(storedRow(a, HUNT)?.counts).toEqual({ a: 1 });
    monitor.set(null);
  });
});

describe('daily contracts', () => {
  const board = QUEST_CONTENT.quests!.boards[0]!;
  /** Fixture board: 2 of 3 contracts a day, at most 2 a day. */
  const offered = (day: string) => contractsOfDay(board, day).map((contract) => contract.id);

  it('offer, limit, abandon, and the change of the day', async () => {
    harness = await startQuestServer(db);
    const a = await enterOpen(harness, await newQuester(db, { pelts: 3 }));
    const { day } = a.quests;
    const [first, second] = offered(day);
    const missing = board.contracts.find(({ id }) => !offered(day).includes(id))!.id;
    expect(await accept(a, TRADER, first!)).toMatchObject({
      change: 'accepted',
      entry: { questId: first, period: day },
    });
    expect(await refuse(a, 'quest_accept', { npcId: TRADER, questId: missing })).toMatchObject({
      reason: 'not_today',
    });
    // An abandoned contract does not count and can be taken again.
    await ask(a, 'quest_abandon', { questId: first }, 'quest_update');
    await sleep(500); // quest_accept: 3 per second
    await accept(a, TRADER, first!);
    await ask(a, 'quest_accept', { npcId: TRADER, questId: second }, 'quest_update');
    expect(await counterValue(metrics().accepted, { category: 'contract' })).toBe(3);
    await eventually(() => expect(db.store.active.get(a.character.id)?.size).toBe(2));

    // 04:00: a new day without a reload; yesterday's contracts stay active.
    const room = (
      harness.colyseus.getRoomById(a.room.roomId) as unknown as {
        quests: { day: { endsAtMs: number }; deps: { now: () => number } };
      }
    ).quests;
    const nextDay = questDay(room.day.endsAtMs, QUEST_CONTENT.quests!.rules.daily);
    const at = room.day.endsAtMs;
    room.deps.now = () => at;
    await eventually(() => expect(lastLog(a)?.day).toBe(nextDay.day), 8000);
    expect(lastLog(a)).toMatchObject({ acceptedToday: 0, doneToday: [] });
    expect(lastLog(a)?.active.map((entry) => entry.period)).toEqual([day, day]);
  }, 15_000);

  it('the limit of a day counts running and finished contracts, not abandoned ones', async () => {
    const content = structuredClone(QUEST_CONTENT);
    content.quests!.boards[0]!.per_day = 3; // all three on the list, two may be taken
    harness = await startQuestServer(db, { content });
    const a = await enterOpen(harness, await newQuester(db, { pelts: 2 }));
    const take = (questId: string) =>
      ask(a, 'quest_accept', { npcId: TRADER, questId }, 'quest_update');
    await talkTo(a, TRADER);
    await take('contract.test_pelts');
    await ask(
      a,
      'quest_turn_in',
      { npcId: TRADER, questId: 'contract.test_pelts' },
      'quest_completed',
    );
    await take('contract.test_cull');
    const third = { npcId: TRADER, questId: 'contract.test_patrol' };
    expect(await refuse(a, 'quest_accept', third)).toMatchObject({
      reason: 'daily_limit',
      i18nKey: 'error.quest_daily_limit',
    });
    await ask(a, 'quest_abandon', { questId: 'contract.test_cull' }, 'quest_update');
    await sleep(700); // quest_accept: 3 per second
    expect(await take('contract.test_patrol')).toMatchObject({ change: 'accepted' });
  });

  it('a finished contract is stored under its day and done for today', async () => {
    harness = await startQuestServer(db);
    const character = await newQuester(db, { pelts: 3 });
    const { day } = questDay(Date.now(), QUEST_CONTENT.quests!.rules.daily);
    const questId = 'contract.test_pelts';
    await db.quests.saveActive(character.id, {
      insert: [{ questId, period: day, stage: 0, counts: {}, points: {} }],
    });
    const a = await enterOpen(harness, character);
    expect(a.quests).toMatchObject({ acceptedToday: 1, active: [{ questId, period: day }] });
    await talkTo(a, TRADER);
    await ask(a, 'quest_turn_in', { npcId: TRADER, questId }, 'quest_completed');
    expect(completions(a)[0]).toMatchObject({ questId, period: day, next: null });
    expect(await refuse(a, 'quest_accept', { npcId: TRADER, questId })).toMatchObject({
      reason: 'already_done',
    });
    const left = db.inventory.snapshotOf(character.id)!.items.find((i) => i.itemId === PELT);
    expect(left?.qty).toBe(1);
    await a.room.leave();
    const b = await enterOpen(harness, character);
    expect(b.quests).toMatchObject({
      acceptedToday: 1,
      active: [],
      done: [],
      doneToday: [questId],
    });
    expect(rejections(b)).toEqual([]);
    expectVerified(db, character.id);
  });
});

describe('reconnection', () => {
  it('gets the whole log again after `self`', async () => {
    harness = await startQuestServer(db, { reconnectWindowS: 5 });
    const a = await enterOpen(harness, await newQuester(db));
    await accept(a, TRADER, TALK);
    a.room.reconnection.enabled = true;
    a.room.reconnection.minUptime = 0;
    void a.room.leave(false); // drop without consent: the SDK reconnects on its own
    await a.log.next<SelfMessage>('self', 2, 8000);
    const log = await a.log.next('quest_log', 2);
    expect(log).toMatchObject({ available: true, active: [{ questId: TALK }] });
  }, 12_000);
});
