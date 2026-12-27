/**
 * G1 (docs/milestones/G1.md, design §15 „same character“): a guest plays in the real room, puts something into his chest, leaves, becomes a
 * player by the link in his e-mail, chooses his name and comes back: the same ids, things, level and quests, and only then he may write.
 * The same life on in-memory stores and, with `DATABASE_URL`, on PostgreSQL, where `inventory verify` has to be clean as well.
 */
import type {
  ChatMessage,
  ChatRejectedMessage,
  ChestDeltaMessage,
  ChestOpenMessage,
  InventoryMessage,
} from '@ronnage/protocol';
import { withTestChests } from '@ronnage/sim/testing';
import { afterEach, describe, expect, it } from 'vitest';
import type { EmailVerificationRepository } from '../src/auth/types';
import { CharacterDeletionGate } from '../src/characters/presence-gate';
import { createCharacterService } from '../src/characters/service';
import type { CharacterRepository } from '../src/characters/types';
import { createGuestDoor } from '../src/guests/door';
import type { GuestRepository } from '../src/guests/types';
import { inventoryRulesOf } from '../src/inventory';
import type { InventoryRepository } from '../src/inventory/types';
import type { ModerationRepository } from '../src/moderation/types';
import {
  createCharacterRepository,
  createDatabase,
  createEmailVerificationRepository,
  createGuestRepository,
  createInventoryAdminRepository,
  createInventoryRepository,
  createMemoryAccountRepository,
  createMemoryCharacterRepository,
  createMemoryEmailVerificationRepository,
  createMemoryGuestRepository,
  createMemoryInventoryRepository,
  createMemoryModerationRepository,
  createMemoryQuestRepository,
  createMemorySessionRepository,
  createModerationRepository,
  createQuestRepository,
} from '../src/persistence';
import { createMemoryQuestStore } from '../src/persistence/memory-quests';
import type { QuestRepository } from '../src/characters/quests';
import { TEST_CLASS, TEST_ZONE, testDeps } from './fixtures';
import { guestInput, newClaim, newHash } from './guests-repository-cases';
import { createOwnDatabase, MIGRATIONS_DIR } from './support-db';
import { TEST_GUESTS } from './support-guests';
import {
  ask,
  BETWEEN,
  DRAUGHT,
  enterOpen,
  lastLog,
  progressOf,
  QUEST_CONTENT,
  readyTalk,
  TALK,
  TALK_XP,
  TRADER,
  turnInTalk,
} from './support-quests';
import { eventually, type RoomHarness, startRoomServer } from './support-room';

const url = process.env.DATABASE_URL;
const CONTENT = { ...withTestChests(QUEST_CONTENT), guests: TEST_GUESTS };
const RULES = inventoryRulesOf(CONTENT);
const GIVEN = 'HostTichýRys';

interface Stores {
  readonly guests: GuestRepository;
  readonly links: EmailVerificationRepository;
  readonly characters: CharacterRepository;
  readonly inventory: InventoryRepository;
  readonly quests: QuestRepository;
  readonly moderation: ModerationRepository;
  /** The moderation store of the tests has accounts of its own; PostgreSQL knows by itself. */
  readonly kind?: (accountId: string, kind: 'guest' | 'player') => void;
  readonly verify?: () => Promise<boolean>;
  readonly close: () => Promise<void>;
}

const newDoor = () => createGuestDoor({ content: TEST_GUESTS, max: 2, perDay: 200 });

function inMemory(): Promise<Stores> {
  const quests = createMemoryQuestStore();
  const accounts = createMemoryAccountRepository();
  const characters = createMemoryCharacterRepository({ accounts, quests });
  const links = createMemoryEmailVerificationRepository(accounts);
  const moderation = createMemoryModerationRepository(newDoor());
  return Promise.resolve({
    guests: createMemoryGuestRepository({
      ...{ accounts, characters, emailVerifications: links },
      sessions: createMemorySessionRepository(),
    }),
    links,
    characters,
    inventory: createMemoryInventoryRepository(RULES, { quests }),
    quests: createMemoryQuestRepository(quests),
    moderation,
    kind: (accountId, kind) => moderation.setGuest(accountId, kind),
    close: () => Promise.resolve(),
  });
}

async function onPostgres(): Promise<Stores> {
  const own = await createOwnDatabase(url!, 'room_guest');
  const database = createDatabase(own.url);
  await database.migrate(MIGRATIONS_DIR);
  const { db } = database;
  return {
    guests: createGuestRepository(db),
    links: createEmailVerificationRepository(db),
    characters: createCharacterRepository(db),
    inventory: createInventoryRepository(db, RULES),
    quests: createQuestRepository(db),
    moderation: createModerationRepository(db, newDoor()),
    async verify() {
      const report = await createInventoryAdminRepository(db).verify();
      return report.ok && report.characters.length === 1;
    },
    async close() {
      await database.close();
      await own.drop();
    },
  };
}

const running: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of running.splice(0).reverse()) await close();
});

/** One guest from his first step to his own name. */
async function life(stores: Stores): Promise<void> {
  running.push(stores.close);
  const { characters, inventory, guests } = stores;
  const gate = new CharacterDeletionGate();
  const harness: RoomHarness = await startRoomServer(({ tokens }) =>
    testDeps({
      ...{ tokens, characters, inventory, quests: stores.quests },
      ...{ moderation: stores.moderation, content: CONTENT, characterGate: gate },
    }),
  );
  running.push(async () => {
    await harness.colyseus.cleanup();
    await harness.colyseus.shutdown();
  });
  const input = guestInput(GIVEN, new Date());
  const place = { zoneId: TEST_ZONE.id, ...BETWEEN, hp: 100, mp: 50, appearance: {} };
  const created = await guests.create(
    { ...input, character: { ...input.character, ...place, classId: TEST_CLASS.id } },
    new Date(),
  );
  if (!created.ok) throw new Error(created.reason);
  const { account, character } = created;
  stores.kind?.(account.id, 'guest');
  const openChest = (player: Parameters<typeof ask>[0]) =>
    ask<ChestOpenMessage>(
      player,
      'npc_interact',
      { npcId: TRADER, seq: 9, open: 'chest' },
      'chest_open',
    );
  const say = { channel: 'say', text: 'Ahoj' };

  // He finishes a quest and keeps one of the two draughts of its reward in his chest.
  const guest = await enterOpen(harness, character);
  await readyTalk(guest);
  expect(await turnInTalk(guest)).toMatchObject({ xp: TALK_XP, currency: 5 });
  await openChest(guest);
  const reward = (await inventory.load(character.id, []))?.items.find(
    ({ itemId }) => itemId === DRAUGHT,
  );
  await ask<ChestDeltaMessage>(
    guest,
    'chest_put',
    { npcId: TRADER, chest: 'own', lines: [{ instanceId: reward?.instanceId, qty: 1 }] },
    'chest_delta',
  );
  const refusal = await ask<ChatRejectedMessage>(guest, 'chat', say, 'chat_rejected');
  expect(refusal.reason).toBe('guest');
  await guest.room.leave(true);
  await eventually(async () => {
    expect((await characters.findOwned(account.id, character.id))?.xp).toBe(TALK_XP);
    expect(gate.isPresent(character.id)).toBe(false);
  });

  /** What must not change; versions and dates move with every save. */
  const has = async () => {
    const record = await characters.findOwned(account.id, character.id);
    const chests = await inventory.openChests(character.id);
    return {
      character: [record?.id, record?.level, record?.xp, record?.sp, record?.classId],
      bag: await inventory.load(character.id, []),
      chest: chests?.own,
      quests: await stores.quests.load(character.id, { contractsSince: '2000-01-01' }),
    };
  };
  const before = await has();
  expect(before.bag).toMatchObject({ currency: 5, items: [{ itemId: DRAUGHT, qty: 1 }] });
  expect(before.chest?.items).toMatchObject([{ itemId: DRAUGHT, qty: 1 }]);

  // The click in the e-mail.
  const claim = newClaim();
  const link = { accountId: account.id, tokenHash: newHash() };
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 60_000);
  expect(await guests.claim({ ...link, expiresAt }, claim, now)).toBe('ok');
  expect(await stores.links.consume(link.tokenHash, now)).toMatchObject({ ok: true, turned: true });
  stores.kind?.(account.id, 'player');
  expect(await has()).toEqual(before);

  // A client that skips the choice of the name stays silent; the name waits until he is out of the world.
  const skipped = await enterOpen(harness, character);
  expect(await ask(skipped, 'chat', say, 'chat_rejected')).toMatchObject({ reason: 'guest' });
  const service = createCharacterService({ characters, content: CONTENT, gate });
  const choose = () => service.chooseName(account.id, character.id, 'Vavřinec');
  expect(await choose()).toEqual({ ok: false, error: 'character_online' });
  await skipped.room.leave(true);
  await eventually(() => expect(gate.isPresent(character.id)).toBe(false));
  await eventually(async () => expect(await choose()).toMatchObject({ ok: true }));

  const named = (await characters.findOwned(account.id, character.id))!;
  expect(named).toMatchObject({ id: character.id, name: 'Vavřinec' });
  const player = await enterOpen(harness, named);
  expect(await ask<ChatMessage>(player, 'chat', say, 'chat_message')).toMatchObject({
    fromName: 'Vavřinec',
    text: 'Ahoj',
  });
  expect(progressOf(player)?.xp).toBe(TALK_XP);
  expect(lastLog(player)?.done).toEqual([TALK]);
  const [bag] = player.log.all<InventoryMessage>('inventory');
  expect(bag).toMatchObject({ currency: 5, items: [{ itemId: DRAUGHT, qty: 1 }] });
  expect((await openChest(player)).own.items).toMatchObject([{ itemId: DRAUGHT, qty: 1 }]);
  await player.room.leave(true);
  await eventually(() => expect(gate.isPresent(character.id)).toBe(false));
  expect(await has()).toEqual(before);
  if (stores.verify) expect(await stores.verify()).toBe(true);
}

describe('a guest becomes a player and stays the same character', () => {
  it('in memory', async () => life(await inMemory()), 30_000);
  it.skipIf(!url)('on PostgreSQL', async () => life(await onPostgres()), 60_000);
});
