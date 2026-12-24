/**
 * M6.1 "exactly once" (ADR 0051): one test per row of the table in docs/milestones/M6.1.md §7.3, over
 * real connections. The stores outlive the server, so "the server was killed" is a second server on the
 * same stores. Every test ends with the reward and the XP in the stores exactly once and a clean
 * ledger (`expectTalkPaidOnce`). PostgreSQL: quest-repository.db.test.ts.
 */
import type { InventoryMessage } from '@ronnage/protocol';
import type { CharacterStateUpdate, SaveCharacterResult } from '../src/characters/types';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  completions,
  createQuestDb,
  doneRow,
  DRAUGHT,
  enter,
  enterOpen,
  expectTalkPaidOnce,
  expectVerified,
  accept,
  FETCH,
  HUNT,
  KEEPER,
  kill,
  lastLog,
  newQuester,
  PELT,
  progressOf,
  QUEST_CONTENT,
  readyTalk,
  rejections,
  roomOf,
  startQuestServer,
  TALK,
  TALK_XP,
  TRADER,
  turnInTalk,
  updates,
  type QuestDb,
  type Quester,
} from './support-quests';
import { eventually, type RoomHarness } from './support-room';

const servers: RoomHarness[] = [];
async function start(...args: Parameters<typeof startQuestServer>): Promise<RoomHarness> {
  const harness = await startQuestServer(...args);
  servers.push(harness);
  return harness;
}
async function stop(harness: RoomHarness): Promise<void> {
  servers.splice(servers.indexOf(harness), 1);
  await harness.colyseus.shutdown();
}
afterEach(async () => {
  vi.restoreAllMocks();
  while (servers[0]) await stop(servers[0]);
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Holds back every character save until `release`. */
function holdSaves(db: QuestDb): () => void {
  let release = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  const save = db.characters.saveState.bind(db.characters);
  db.characters.saveState = async (update: CharacterStateUpdate): Promise<SaveCharacterResult> => {
    await gate;
    return save(update);
  };
  return release;
}

describe('quest XP exactly once (M6.1.md §7.3)', () => {
  it('plain hand-in: reward and XP once, stored right away with the mark', async () => {
    const db = createQuestDb();
    const harness = await start(db);
    const a = await enterOpen(harness, await newQuester(db));
    await readyTalk(a);
    expect(await turnInTalk(a)).toEqual({
      questId: TALK,
      period: '',
      xp: TALK_XP,
      sp: 3,
      currency: 5,
      items: [{ itemId: 'item.trade_draught', qty: 2 }],
      next: HUNT,
    });
    // No autosave runs here: the save with trigger `quest` stored it.
    await expectTalkPaidOnce(db, a.character.id);
    expect(db.characters.savesOf(a.character.id)).toHaveLength(1);
    await a.room.leave();
    await eventually(() => expect(db.characters.savesOf(a.character.id)).toHaveLength(2));
    // Marked already: later saves carry nothing.
    expect(db.characters.savesOf(a.character.id)[1]).not.toHaveProperty('questXp');
    await expectTalkPaidOnce(db, a.character.id);
  });

  it('server killed between commit and save: paid at the next join, once', async () => {
    const db = createQuestDb();
    let harness = await start(db);
    const character = await newQuester(db);
    const a = await enterOpen(harness, character);
    await readyTalk(a);
    db.characters.saveMode = 'throw';
    await turnInTalk(a);
    await stop(harness);
    expect(db.characters.records.get(character.id)?.xp).toBe(0);
    expect(doneRow(db, character.id, TALK)?.xpApplied).toBe(false);

    db.characters.saveMode = 'ok';
    harness = await start(db);
    const b = await enterOpen(harness, character);
    await eventually(() => expect(completions(b)).toHaveLength(1));
    // The goods came with the transaction; only the XP is paid now.
    expect(completions(b)[0]).toMatchObject({ questId: TALK, xp: TALK_XP, currency: 0, items: [] });
    await eventually(() => expect(progressOf(b)?.xp).toBe(TALK_XP));
    await expectTalkPaidOnce(db, character.id);

    // And never again, in this server or in the next one.
    await b.room.leave();
    await stop(harness);
    harness = await start(db);
    const c = await enterOpen(harness, character);
    expect(c.quests).toMatchObject({ active: [], done: [TALK] });
    expect(completions(c)).toEqual([]);
    expect(progressOf(c)?.xp).toBe(TALK_XP);
    await expectTalkPaidOnce(db, character.id);
  });

  it('rejoin before the leave save finished: not paid again', async () => {
    const db = createQuestDb();
    const harness = await start(db);
    const release = holdSaves(db);
    const a = await enterOpen(harness, await newQuester(db));
    await readyTalk(a);
    await turnInTalk(a);
    await a.room.leave();
    const b = await enterOpen(harness, a.character);
    // The row says unpaid, the level (from the leave) contains it.
    expect(doneRow(db, a.character.id, TALK)?.xpApplied).toBe(false);
    expect(b.quests.done).toEqual([TALK]);
    await sleep(300);
    expect(completions(b)).toEqual([]);
    expect(progressOf(b)?.xp).toBe(TALK_XP);
    release();
    await expectTalkPaidOnce(db, a.character.id);
    await b.room.leave();
    await sleep(200);
    await expectTalkPaidOnce(db, a.character.id);
  });

  it('the commit lands after the character left and came back: paid once', async () => {
    const db = createQuestDb();
    const harness = await start(db);
    const a = await enterOpen(harness, await newQuester(db));
    await readyTalk(a);
    db.inventory.setApplyDelayMs(500);
    a.room.send('quest_turn_in', { npcId: TRADER, questId: TALK });
    await sleep(150); // requested in the sim, waiting in the DB
    // Reload of the page: the new connection finds the character gone from the zone.
    const left = a.room.leave();
    const b = await enterOpen(harness, a.character);
    await left;
    await eventually(() => expect(completions(b)).toHaveLength(1));
    expect(completions(b)[0]).toMatchObject({ currency: 0, items: [], next: HUNT });
    expect(lastLog(b)).toMatchObject({ active: [], done: [TALK] });
    expect(completions(a)).toEqual([]);
    await expectTalkPaidOnce(db, a.character.id);
    await sleep(300);
    expect(completions(b)).toHaveLength(1);
  });

  it('leave flush after the new onAuth read: no counter runs backwards', async () => {
    const db = createQuestDb();
    const harness = await start(db);
    const a = await enterOpen(harness, await newQuester(db, { level: 5 }));
    await accept(a, KEEPER, HUNT);
    kill(harness, a);
    await eventually(() => expect(updates(a).at(-1)?.entry?.counts).toEqual({ a: 1 }));
    // The counter is not due yet, so only the flush of the leave writes it, slowly.
    expect(db.store.active.get(a.character.id)?.get(HUNT)?.counts).toEqual({});
    const save = db.quests.saveActive.bind(db.quests);
    db.quests.saveActive = async (...args) => {
      await sleep(400);
      return save(...args);
    };
    const left = a.room.leave();
    const b = await enter(harness, a.character);
    await left;
    expect(await b.log.next('quest_log')).toMatchObject({ available: false, active: [] });
    // Closed meanwhile: every quest message is refused.
    b.room.send('quest_abandon', { questId: HUNT });
    await eventually(() => expect(rejections(b)[0]?.reason).toBe('unavailable'));
    await eventually(() => expect(lastLog(b)?.available).toBe(true));
    expect(lastLog(b)?.active).toEqual([{ questId: HUNT, period: '', stage: 0, counts: { a: 1 } }]);
    expect(db.store.active.get(a.character.id)?.get(HUNT)?.counts).toEqual({ a: 1 });
  });

  it('the leave save fails, rejoin after 30 s: level of the DB, paid once', async () => {
    const db = createQuestDb();
    const harness = await start(db, { saveRetryDelaysMs: [] });
    const a = await enterOpen(harness, await newQuester(db));
    await readyTalk(a);
    db.characters.saveMode = 'throw';
    await turnInTalk(a);
    await a.room.leave();
    // Both the `quest` save and the leave save failed (every try of it).
    await eventually(() => expect(db.characters.savesOf(a.character.id)).toHaveLength(2));
    expect(db.characters.records.get(a.character.id)?.xp).toBe(0);
    db.characters.saveMode = 'ok';
    const now = Date.now;
    vi.spyOn(Date, 'now').mockImplementation(() => now() + 31_000);
    const b = await enterOpen(harness, a.character);
    await eventually(() => expect(completions(b)).toHaveLength(1));
    expect(progressOf(b)?.xp).toBe(TALK_XP);
    await expectTalkPaidOnce(db, a.character.id);
  });

  it('the same within 30 s: the level of the leave with its mark, stored by the next save', async () => {
    const db = createQuestDb();
    const harness = await start(db, { autosaveIntervalS: 0.3 });
    const a = await enterOpen(harness, await newQuester(db));
    await readyTalk(a);
    db.characters.saveMode = 'throw';
    await turnInTalk(a);
    await a.room.leave();
    const b = await enterOpen(harness, a.character);
    expect(progressOf(b)?.xp).toBe(TALK_XP);
    await eventually(() => expect(db.characters.savesOf(a.character.id).length).toBeGreaterThan(3));
    expect(doneRow(db, a.character.id, TALK)?.xpApplied).toBe(false);
    db.characters.saveMode = 'ok';
    await expectTalkPaidOnce(db, a.character.id);
    expect(completions(b)).toEqual([]);
  });

  it('at the top level the XP is lost, the row is marked all the same', async () => {
    const db = createQuestDb();
    const harness = await start(db);
    const a = await enterOpen(harness, await newQuester(db, { level: 10 }));
    await readyTalk(a);
    expect(await turnInTalk(a)).toMatchObject({ xp: TALK_XP, currency: 5 });
    await eventually(() => expect(doneRow(db, a.character.id, TALK)?.xpApplied).toBe(true));
    expect(db.characters.records.get(a.character.id)).toMatchObject({ level: 10, xp: 0 });
    expectVerified(db, a.character.id);
  });
});

describe('quest hand-in under pressure', () => {
  it('a save that fails twice and then succeeds marks the row once', async () => {
    const db = createQuestDb();
    const harness = await start(db, { autosaveIntervalS: 0.2 });
    const a = await enterOpen(harness, await newQuester(db));
    await readyTalk(a);
    db.characters.saveMode = 'throw';
    await turnInTalk(a);
    // The save of the hand-in and an autosave at least: both carry the key, both fail.
    const carrying = () => db.characters.savesOf(a.character.id).filter((save) => save.questXp);
    await eventually(() => expect(carrying().length).toBeGreaterThanOrEqual(2));
    expect(carrying()[1]?.questXp).toEqual([{ questId: TALK, period: '' }]);
    db.characters.saveMode = 'ok';
    await expectTalkPaidOnce(db, a.character.id);
    const count = db.characters.savesOf(a.character.id).length;
    await eventually(() =>
      expect(db.characters.savesOf(a.character.id).length).toBeGreaterThan(count),
    );
    expect(db.characters.savesOf(a.character.id).at(-1)).not.toHaveProperty('questXp');
  });

  it('a double click pays once, the second one is refused', async () => {
    const db = createQuestDb();
    const harness = await start(db);
    db.inventory.setApplyDelayMs(100);
    const a = await enterOpen(harness, await newQuester(db));
    await readyTalk(a);
    a.room.send('quest_turn_in', { npcId: TRADER, questId: TALK });
    a.room.send('quest_turn_in', { npcId: TRADER, questId: TALK });
    await eventually(() => expect(rejections(a)).toHaveLength(1));
    expect(rejections(a)[0]).toMatchObject({ action: 'turn_in', questId: TALK, reason: 'busy' });
    await eventually(() => expect(completions(a)).toHaveLength(1));
    await expectTalkPaidOnce(db, a.character.id);
    expect(completions(a)).toHaveLength(1);
  });

  it('a second window that takes the character over during the hand-in: paid once', async () => {
    const db = createQuestDb();
    const harness = await start(db);
    const a = await enterOpen(harness, await newQuester(db));
    await readyTalk(a);
    db.inventory.setApplyDelayMs(400);
    a.room.send('quest_turn_in', { npcId: TRADER, questId: TALK });
    await sleep(150);
    // The join waits for the transaction, so the commit reaches the sim right around the takeover:
    // the completion goes to the old window or to the new one, never to both.
    const b = await enter(harness, a.character);
    expect(b.entity).toBe(a.entity);
    expect(await b.log.next('quest_log')).toMatchObject({ available: true });
    await eventually(() => expect([...completions(a), ...completions(b)]).toHaveLength(1));
    await expectTalkPaidOnce(db, a.character.id);
    const known = lastLog(b)?.done.includes(TALK) || completions(b).length === 1;
    expect(known).toBe(true);
    expect([...completions(a), ...completions(b)]).toHaveLength(1);
  });

  it('the DB has it already (`already_claimed`): the log is read again, nothing is paid twice', async () => {
    const db = createQuestDb();
    const harness = await start(db);
    const a = await enterOpen(harness, await newQuester(db));
    await readyTalk(a);
    // Finished behind the back of the sim; the bag moved with it.
    const paid = await db.inventory.apply({
      characterId: a.character.id,
      reason: 'quest_reward',
      expectedRevision: 1,
      sourceRef: `quest:${TALK}`,
      ops: [
        { op: 'currency', delta: 5 },
        { op: 'create', itemId: DRAUGHT, qty: 2, slot: 'bag:0' },
      ],
      quest: { questId: TALK, period: '', xp: TALK_XP, sp: 3 },
    });
    expect(paid.ok).toBe(true);
    // Conflict (the revision moved), one retry on the fresh view, already_claimed, resync.
    a.room.send('quest_turn_in', { npcId: TRADER, questId: TALK });
    await eventually(() => expect(completions(a)).toHaveLength(1));
    expect(rejections(a)).toEqual([]);
    expect(lastLog(a)).toMatchObject({ available: true, active: [], done: [TALK] });
    await expectTalkPaidOnce(db, a.character.id);
  });
});

describe('quest hand-in whose answer got lost', () => {
  /** The next hand-in commits, but the room hears `db_error`. */
  function loseAnswer(db: QuestDb): void {
    const apply = db.inventory.apply.bind(db.inventory);
    db.inventory.apply = async (input) => {
      const result = await apply(input);
      if (!input.quest || !result.ok) return result;
      db.inventory.apply = apply;
      return { ok: false, reason: 'db_error' };
    };
  }
  const handInFetch = (player: Quester) =>
    player.room.send('quest_turn_in', {
      npcId: KEEPER,
      questId: FETCH,
      choice: 'item.trade_cap',
    });
  const rewardsOf = (db: QuestDb, characterId: string) =>
    db.inventory.ledger.filter(
      (row) => row.characterId === characterId && row.reason === 'quest_reward',
    );

  it('a talk quest: `failed`, then the XP without another click', async () => {
    const db = createQuestDb();
    const harness = await start(db);
    const a = await enterOpen(harness, await newQuester(db));
    await readyTalk(a);
    loseAnswer(db);
    a.room.send('quest_turn_in', { npcId: TRADER, questId: TALK });
    await eventually(() => expect(completions(a)).toHaveLength(1));
    expect(rejections(a).map(({ reason }) => reason)).toEqual(['failed']);
    expect(completions(a)[0]).toMatchObject({ xp: TALK_XP, currency: 0, items: [], next: HUNT });
    expect(lastLog(a)).toMatchObject({ available: true, active: [], done: [TALK] });
    await expectTalkPaidOnce(db, a.character.id);
  });

  it('the reward took the last place of the bag: finished all the same', async () => {
    const db = createQuestDb();
    const harness = await start(db);
    const character = await newQuester(db);
    const places = QUEST_CONTENT.balance.inventory.slots;
    const filled = await db.inventory.apply({
      characterId: character.id,
      reason: 'gm_grant',
      expectedRevision: 1,
      ops: Array.from({ length: places - 1 }, (_, index) => ({
        op: 'create' as const,
        itemId: 'item.trade_cap',
        qty: 1,
        slot: `bag:${index}` as const,
      })),
    });
    expect(filled.ok).toBe(true);
    const a = await enterOpen(harness, character);
    await readyTalk(a);
    loseAnswer(db);
    a.room.send('quest_turn_in', { npcId: TRADER, questId: TALK });
    await eventually(() => expect(completions(a)).toHaveLength(1));
    expect(lastLog(a)).toMatchObject({ available: true, active: [], done: [TALK] });
    await eventually(() =>
      expect(a.log.all<InventoryMessage>('inventory').at(-1)?.items).toHaveLength(places),
    );
    await expectTalkPaidOnce(db, character.id);
  });

  it('the goods are gone: the quest is finished and the bag is the one of the DB', async () => {
    const db = createQuestDb();
    const harness = await start(db);
    const character = await newQuester(db, { pelts: 3 });
    const a = await enterOpen(harness, character);
    await accept(a, KEEPER, FETCH);
    loseAnswer(db);
    handInFetch(a);
    await eventually(() => expect(completions(a)).toHaveLength(1));
    expect(rejections(a).map(({ reason }) => reason)).toEqual(['failed']);
    expect(lastLog(a)).toMatchObject({ available: true, active: [], done: [FETCH] });
    await eventually(() => {
      const bag = a.log.all<InventoryMessage>('inventory').at(-1);
      const stored = db.inventory.snapshotOf(character.id);
      expect(bag?.revision).toBe(stored?.revision);
      expect(bag?.items.some(({ itemId }) => itemId === PELT)).toBe(false);
    });
    await eventually(() =>
      expect(doneRow(db, character.id, FETCH)).toMatchObject({ xpApplied: true }),
    );
    const rewards = rewardsOf(db, character.id).length;
    // Another click finds nothing to hand in.
    handInFetch(a);
    await eventually(() => expect(rejections(a)).toHaveLength(2));
    expect(rewardsOf(db, character.id)).toHaveLength(rewards);
    expect(completions(a)).toHaveLength(1);
    expectVerified(db, character.id);
  });

  it('nothing was committed: the log opens again and the next click pays once', async () => {
    const db = createQuestDb();
    const harness = await start(db);
    const a = await enterOpen(harness, await newQuester(db, { pelts: 3 }));
    await accept(a, KEEPER, FETCH);
    const apply = db.inventory.apply.bind(db.inventory);
    db.inventory.apply = () => {
      db.inventory.apply = apply;
      return Promise.resolve({ ok: false, reason: 'db_error' });
    };
    const logs = a.log.all('quest_log').length;
    handInFetch(a);
    // Closed, then open with the quest still running.
    await eventually(() => expect(a.log.all('quest_log')).toHaveLength(logs + 2));
    expect(lastLog(a)).toMatchObject({ available: true, active: [{ questId: FETCH }], done: [] });
    handInFetch(a);
    await eventually(() => expect(completions(a)).toHaveLength(1));
    expect(completions(a)[0]?.currency).toBeGreaterThan(0);
    expect(rejections(a).map(({ reason }) => reason)).toEqual(['failed']);
    expectVerified(db, a.character.id);
  });
});

describe('quest progress whose write failed at the leave', () => {
  /** A hunter with one kill who left while the DB refused every quest write. */
  async function leftDirty(db: QuestDb, harness: RoomHarness) {
    // Keeps the room alive.
    await enterOpen(harness, await newQuester(db));
    const a = await enterOpen(harness, await newQuester(db, { level: 5 }));
    await accept(a, KEEPER, HUNT);
    await eventually(() => expect(db.store.active.get(a.character.id)?.has(HUNT)).toBe(true));
    kill(harness, a);
    await eventually(() => expect(updates(a).at(-1)?.entry?.counts).toEqual({ a: 1 }));
    const save = db.quests.saveActive.bind(db.quests);
    let refused = 0;
    db.quests.saveActive = () => {
      refused += 1;
      return Promise.reject(new Error('no DB'));
    };
    const room = roomOf(harness, a);
    await a.room.leave();
    await eventually(() => expect(refused).toBe(1));
    db.quests.saveActive = save;
    const stored = () => db.store.active.get(a.character.id)?.get(HUNT)?.counts;
    expect(stored()).toEqual({});
    return { character: a.character, room, stored };
  }

  it('the autosave stores it between onAuth and the spawn: the rows are read again', async () => {
    const db = createQuestDb();
    const harness = await start(db);
    const { character, room, stored } = await leftDirty(db, harness);
    // No `RecentLeave` any more.
    const now = Date.now;
    vi.spyOn(Date, 'now').mockImplementation(() => now() + 31_000);
    const load = db.quests.load.bind(db.quests);
    db.quests.load = async (...args) => {
      const rows = structuredClone(await load(...args));
      db.quests.load = load;
      (room as unknown as { autosave(): void }).autosave();
      await eventually(() => expect(stored()).toEqual({ a: 1 }));
      return rows;
    };
    const b = await enterOpen(harness, character);
    expect(b.quests.active).toMatchObject([{ questId: HUNT, counts: { a: 1 } }]);
    kill(harness, b);
    // The second kill finishes the first stage: nothing was lost.
    await eventually(() => expect(updates(b).at(-1)?.entry?.stage).toBe(1));
    await b.room.leave();
    await eventually(() =>
      expect(db.store.active.get(character.id)?.get(HUNT)).toMatchObject({ stage: 1 }),
    );
  });

  it('a shutdown before the autosave tries it once more', async () => {
    const db = createQuestDb();
    const harness = await start(db);
    const { stored } = await leftDirty(db, harness);
    await stop(harness);
    expect(stored()).toEqual({ a: 1 });
  });
});
