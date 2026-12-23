/**
 * M6.1 room test support: a zone with the two people of `npc-fixture.ts` next to each other, the quests
 * of `quest-fixture.ts`, and ONE set of in-memory stores (characters, inventory, quests) that outlives
 * a game server, like the database does.
 */
import type { ContentBundle } from '@ronnage/content-schema';
import type {
  NpcDialogueMessage,
  ProgressMessage,
  QuestCompletedMessage,
  QuestLogMessage,
  QuestRejectedMessage,
  QuestUpdateMessage,
  SelfMessage,
} from '@ronnage/protocol';
import { ledgerTotals, snapshotTotals, totalsEqual } from '@ronnage/shared';
import type { Simulation } from '@ronnage/sim';
import {
  TEST_KEEPER_ID,
  TEST_TRADER_ID,
  withTestPeople,
  withTestQuests,
} from '@ronnage/sim/testing';
import { expect } from 'vitest';
import type { GameServerDeps } from '../src/app';
import type { CharacterRecord } from '../src/characters/types';
import { inventoryRulesOf } from '../src/inventory';
import {
  createMemoryInventoryRepository,
  type MemoryInventoryRepository,
} from '../src/persistence/memory-inventory';
import {
  createMemoryQuestRepository,
  createMemoryQuestStore,
  type MemoryQuestRepository,
  type MemoryQuestStore,
} from '../src/persistence/memory-quests';
import type { ZoneRoom } from '../src/rooms/ZoneRoom';
import { TEST_ZONE, testContent, testDeps, testMob } from './fixtures';
import {
  eventually,
  FakeCharacters,
  FakeTokens,
  joinAs,
  type Player,
  type RoomHarness,
  startRoomServer,
} from './support-room';

export const TRADER = TEST_TRADER_ID;
export const KEEPER = TEST_KEEPER_ID;
export const TALK = 'quest.test_talk';
export const HUNT = 'quest.test_hunt';
export const FETCH = 'quest.test_fetch';
export const HERBS = 'quest.test_herbs';
export const PELT = 'item.trade_pelt';
export const DRAUGHT = 'item.trade_draught';
/** Quest XP of TALK (`testQuests`). */
export const TALK_XP = 40;
/** Between the two people, in talk range (2.5 m) of both. */
export const BETWEEN = { x: 57, z: 51 };

const QUEST_MOB = testMob('mob.test_prey');

export const QUEST_CONTENT: ContentBundle = withTestQuests(
  withTestPeople({ ...testContent(), mobs: { [QUEST_MOB.id]: QUEST_MOB } }, TEST_ZONE.id, {
    trader: { x: 58, z: 50 },
    keeper: { x: 58, z: 52 },
  }),
  TEST_ZONE.id,
  { mob: QUEST_MOB.id },
);

export interface QuestDb {
  readonly store: MemoryQuestStore;
  readonly characters: FakeCharacters;
  readonly tokens: FakeTokens;
  readonly inventory: MemoryInventoryRepository;
  readonly quests: MemoryQuestRepository;
}

export function createQuestDb(content: ContentBundle = QUEST_CONTENT): QuestDb {
  const store = createMemoryQuestStore();
  const characters = new FakeCharacters();
  characters.quests = store;
  return {
    store,
    characters,
    tokens: new FakeTokens(),
    inventory: createMemoryInventoryRepository(inventoryRulesOf(content), { quests: store }),
    quests: createMemoryQuestRepository(store),
  };
}

/** A game server on `db`; a second one on the same `db` is the server after a restart. */
export async function startQuestServer(
  db: QuestDb,
  overrides: Partial<GameServerDeps> = {},
): Promise<RoomHarness> {
  const { characters, tokens, inventory, quests } = db;
  const harness = await startRoomServer(() =>
    testDeps({ content: QUEST_CONTENT, characters, tokens, inventory, quests, ...overrides }),
  );
  return { ...harness, characters, tokens };
}

export type Quester = Player & { readonly entity: number; readonly character: CharacterRecord };

let names = 0;

/** A character between the two people, holding `pelts`. */
export async function newQuester(
  db: QuestDb,
  options: { pelts?: number; level?: number } = {},
): Promise<CharacterRecord> {
  names += 1;
  const character = db.characters.add({
    name: `Poutnik${names}`,
    level: options.level ?? 1,
    ...BETWEEN,
  });
  const granted = await db.inventory.apply({
    characterId: character.id,
    reason: 'gm_grant',
    expectedRevision: 0,
    ops: [
      { op: 'currency', delta: 1 },
      ...(options.pelts
        ? [{ op: 'create' as const, itemId: PELT, qty: options.pelts, slot: 'bag:0' as const }]
        : []),
    ],
  });
  if (!granted.ok) throw new Error(`grant failed: ${granted.reason}`);
  return character;
}

/** Joins and waits for `self`; the quest log may still be closed. */
export async function enter(harness: RoomHarness, character: CharacterRecord): Promise<Quester> {
  const player = await joinAs(harness, character);
  const { entityId } = await player.log.next<SelfMessage>('self');
  return { ...player, entity: entityId, character };
}

/** Joins and waits for the open quest log. */
export async function enterOpen(
  harness: RoomHarness,
  character: CharacterRecord,
): Promise<Quester & { readonly quests: QuestLogMessage }> {
  const player = await enter(harness, character);
  await eventually(() => expect(lastLog(player)?.available).toBe(true));
  return { ...player, quests: lastLog(player)! };
}

export const lastLog = (player: Player): QuestLogMessage | undefined =>
  player.log.all<QuestLogMessage>('quest_log').at(-1);
export const completions = (player: Player) =>
  player.log.all<QuestCompletedMessage>('quest_completed');
export const rejections = (player: Player) =>
  player.log.all<QuestRejectedMessage>('quest_rejected');
export const updates = (player: Player) => player.log.all<QuestUpdateMessage>('quest_update');
export const progressOf = (player: Player): ProgressMessage | undefined =>
  player.log.all<ProgressMessage>('progress').at(-1);

/** Sends a message and waits for the next message of `type` after it. */
export async function ask<T>(
  player: Player,
  message: string,
  payload: unknown,
  type: string,
  timeout?: number,
): Promise<T> {
  const count = player.log.all(type).length + 1;
  player.room.send(message, payload);
  return player.log.next<T>(type, count, timeout);
}

export const talkTo = (player: Player, npcId: string): Promise<NpcDialogueMessage> =>
  ask(player, 'npc_interact', { npcId, seq: 1 }, 'npc_dialogue');

/** Opens the talk with `npcId` and takes `questId`. */
export async function accept(
  player: Player,
  npcId: string,
  questId: string,
): Promise<QuestUpdateMessage> {
  await talkTo(player, npcId);
  return ask(player, 'quest_accept', { npcId, questId }, 'quest_update');
}

/** TALK up to the open talk with the trader: only `quest_turn_in` is missing. */
export async function readyTalk(player: Player): Promise<void> {
  await accept(player, TRADER, TALK);
  await talkTo(player, KEEPER);
  await talkTo(player, TRADER);
}

export const turnInTalk = (player: Player): Promise<QuestCompletedMessage> =>
  ask(player, 'quest_turn_in', { npcId: TRADER, questId: TALK }, 'quest_completed');

export const roomOf = (harness: RoomHarness, player: Player): ZoneRoom =>
  harness.colyseus.getRoomById<ZoneRoom>(player.room.roomId);
export const simOf = (harness: RoomHarness, player: Player): Simulation =>
  (roomOf(harness, player) as unknown as { sim: Simulation }).sim;

/** One credited kill of the quest mob right beside the character. */
export function kill(harness: RoomHarness, player: Quester): void {
  simOf(harness, player).bus.emit('loot.kill_shares', {
    mob: 0,
    templateId: QUEST_MOB.id,
    ...BETWEEN,
    killer: null,
    shares: [{ characterId: player.character.id, share: 1 }],
  });
}

/** Ledger sums = what the repository holds (`inventory verify`). */
export function expectVerified(db: QuestDb, characterId: string): void {
  const rows = db.inventory.ledger.filter((row) => row.characterId === characterId);
  const held = db.inventory.snapshotOf(characterId);
  expect(held && totalsEqual(ledgerTotals(rows), snapshotTotals(held))).toBe(true);
}

/** The stored done row of a quest. */
export const doneRow = (db: QuestDb, characterId: string, questId: string, period = '') =>
  db.store.done.get(characterId)?.get(`${questId}|${period}`);

/** TALK was paid exactly once: reward in the bag, XP in the stored character, row marked. */
export async function expectTalkPaidOnce(db: QuestDb, characterId: string): Promise<void> {
  await eventually(() => {
    expect(db.characters.records.get(characterId)).toMatchObject({ xp: TALK_XP, sp: 3 });
    expect(doneRow(db, characterId, TALK)).toMatchObject({ xp: TALK_XP, xpApplied: true });
  });
  const rewards = db.inventory.ledger.filter(
    (row) => row.characterId === characterId && row.reason === 'quest_reward',
  );
  expect(rewards.map((row) => row.currencyDelta || row.qtyDelta).sort()).toEqual([2, 5]);
  expect(new Set(rewards.map((row) => row.sourceRef))).toEqual(new Set([`quest:${TALK}`]));
  expectVerified(db, characterId);
}
