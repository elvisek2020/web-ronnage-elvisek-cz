/**
 * M6.1 quests on PostgreSQL (ADR 0051, docs/milestones/M6.1.md §7): the Drizzle writers of a quest log
 * against the shared cases, the constraints of migration 0015, the `quests` CLI end to end, and the
 * "exactly once" path of a whole room: server killed between the commit of a hand-in and the save of
 * the level, rejoin during the transaction, `inventory verify` = 0. Needs a disposable PostgreSQL:
 * `DATABASE_URL=postgres://... pnpm --filter @ronnage/server test`.
 */
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { characterNameKey } from '@ronnage/shared';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CharacterRecord, CharacterRepository } from '../src/characters/types';
import type { QuestAdminRepository } from '../src/characters/quest-admin';
import type { QuestRepository } from '../src/characters/quests';
import { inventoryRulesOf } from '../src/inventory';
import {
  createAccountRepository,
  createCharacterRepository,
  createDatabase,
  createInventoryAdminRepository,
  createInventoryRepository,
  createQuestAdminRepository,
  createQuestRepository,
  type Database,
  schema,
} from '../src/persistence';
import { TEST_CLASS, TEST_ZONE, testDeps } from './fixtures';
import { CASE_RULES } from './inventory-repository-cases';
import { describeQuestRepositories } from './quest-repository-cases';
import { testEmail } from './support-http';
import {
  BETWEEN,
  completions,
  enterOpen,
  progressOf,
  QUEST_CONTENT,
  readyTalk,
  TALK,
  TALK_XP,
  TRADER,
  turnInTalk,
} from './support-quests';
import { eventually, FakeTokens, type RoomHarness, startRoomServer } from './support-room';

const url = process.env.DATABASE_URL;
const migrationsDir = fileURLToPath(new URL('../drizzle', import.meta.url));
const SERVER_DIR = fileURLToPath(new URL('..', import.meta.url));
const SINCE = { contractsSince: '2000-01-01' };

const rowOf = (questId: string) => ({ questId, period: '', stage: 0, counts: {}, points: {} });

describe.skipIf(!url)('quests on PostgreSQL', () => {
  const database: Database = createDatabase(url ?? 'postgres://unused');
  const { db } = database;
  const accounts = createAccountRepository(db);
  const characters: CharacterRepository = createCharacterRepository(db);
  const quests: QuestRepository = createQuestRepository(db);
  const admin: QuestAdminRepository = createQuestAdminRepository(db);
  const createdAccounts: string[] = [];

  beforeAll(async () => {
    await database.migrate(migrationsDir);
  });
  afterAll(async () => {
    if (createdAccounts.length > 0) {
      await db.delete(schema.account).where(inArray(schema.account.id, createdAccounts));
    }
    await database.close();
  });

  async function newCharacter(): Promise<CharacterRecord> {
    const account = await accounts.create({ email: testEmail('dbquest'), passwordHash: 'x' });
    if (!account.ok) throw new Error('account not created');
    createdAccounts.push(account.account.id);
    let name = 'Quest';
    for (const byte of randomBytes(8)) name += 'abcdefghijklmnopqrstuvwxyz'[byte % 26];
    const created = await characters.create(
      {
        accountId: account.account.id,
        name,
        nameKey: characterNameKey(name),
        classId: TEST_CLASS.id,
        zoneId: TEST_ZONE.id,
        ...BETWEEN,
        hp: 100,
        mp: 50,
      },
      1,
    );
    if (!created.ok) throw new Error(created.reason);
    return created.character;
  }
  const ledgerOf = async (characterId: string) =>
    db
      .select()
      .from(schema.itemLedger)
      .where(eq(schema.itemLedger.characterId, characterId))
      .orderBy(asc(schema.itemLedger.id));

  describeQuestRepositories('PostgreSQL quest stores', () =>
    Promise.resolve({
      quests,
      inventory: createInventoryRepository(db, CASE_RULES),
      characters,
      newCharacter: async () => (await newCharacter()).id,
      ledgerOf,
    }),
  );

  describe('tables of migration 0015', () => {
    it('the done row names the transaction of its reward', async () => {
      const { id } = await newCharacter();
      const inventory = createInventoryRepository(db, CASE_RULES);
      const result = await inventory.apply({
        characterId: id,
        reason: 'quest_reward',
        expectedRevision: 0,
        ops: [{ op: 'currency', delta: 5 }],
        quest: { questId: TALK, period: '', xp: 1, sp: 0 },
      });
      const [row] = await db
        .select()
        .from(schema.characterQuestDone)
        .where(eq(schema.characterQuestDone.characterId, id));
      expect(result).toMatchObject({ ok: true, txId: row?.txId });
      expect(row?.xpApplied).toBe(false);
    });

    it('refuses a period that is no day, a stage out of range and an empty id', async () => {
      const { id } = await newCharacter();
      await expect(
        quests.saveActive(id, { insert: [{ ...rowOf(TALK), period: 'today' }] }),
      ).rejects.toThrow();
      await expect(
        quests.saveActive(id, { insert: [{ ...rowOf(TALK), stage: 8 }] }),
      ).rejects.toThrow();
      await expect(quests.saveActive(id, { insert: [rowOf('q')] })).rejects.toThrow();
      expect((await quests.load(id, SINCE)).active).toEqual([]);
    });

    it('a missing character and a malformed id write nothing; rows go with the character', async () => {
      await quests.saveActive('00000000-0000-4000-8000-000000000000', { insert: [rowOf(TALK)] });
      await quests.saveActive('nope', { insert: [rowOf(TALK)] });
      expect(await quests.load('nope', SINCE)).toMatchObject({ active: [], done: [] });
      const { id } = await newCharacter();
      await quests.saveActive(id, { insert: [rowOf(TALK)] });
      await db.delete(schema.character).where(eq(schema.character.id, id));
      const left = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(schema.characterQuest)
        .where(eq(schema.characterQuest.characterId, id));
      expect(left[0]?.n).toBe(0);
    });
  });

  describe('operator CLI', () => {
    const cli = (...args: string[]) =>
      spawnSync('npx', ['tsx', 'src/cli/quests.ts', ...args], {
        cwd: SERVER_DIR,
        encoding: 'utf8',
        env: { ...process.env, DATABASE_URL: url },
      });

    it('shows a log, refuses a character in the game, abandons and audits', async () => {
      const character = await newCharacter();
      const { id, name } = character;
      await quests.saveActive(id, { insert: [{ ...rowOf(TALK), counts: { a: 1 } }] });
      const save = (leftWorld: boolean, expectedVersion: number) =>
        characters.saveState({
          characterId: id,
          expectedVersion,
          zoneId: TEST_ZONE.id,
          ...BETWEEN,
          heading: 0,
          hp: 1,
          mp: 1,
          leftWorld,
        });
      await save(false, 1); // an autosave: the character plays
      const online = cli('abandon', name, TALK);
      expect(online.stderr).toContain('is in the game');
      expect(online.status).toBe(1);
      await save(true, 2);
      const shown = cli('show', name, '--json');
      expect(shown.status, shown.stderr).toBe(0);
      expect(JSON.parse(shown.stdout)).toMatchObject({
        character: { id },
        online: false,
        active: [{ questId: TALK, stage: 0, counts: { a: 1 } }],
        done: [],
      });
      const done = cli('abandon', name, TALK, '--operator', 'test');
      expect(done.status, done.stderr).toBe(0);
      expect((await quests.load(id, SINCE)).active).toEqual([]);
      expect(cli('abandon', name, TALK).stderr).toContain('has no running');
      const audit = await db
        .select()
        .from(schema.gmAudit)
        .where(
          and(
            eq(schema.gmAudit.targetAccountId, character.accountId),
            eq(schema.gmAudit.command, 'quest_abandon'),
          ),
        )
        .orderBy(asc(schema.gmAudit.id));
      expect(audit.map((row) => [row.actorLabel, row.result, row.applied])).toEqual([
        ['cli', 'online', false],
        ['cli:test', 'ok', true],
        ['cli', 'not_active', false],
      ]);
      expect(await admin.show('00000000-0000-4000-8000-000000000000')).toBeNull();
    }, 60_000);
  });

  describe('a room on PostgreSQL', () => {
    const tokens = new FakeTokens();
    const inventoryAdmin = createInventoryAdminRepository(db);
    let failSaves = false;
    let applyDelayMs = 0;
    const flaky: CharacterRepository = {
      ...characters,
      saveState: (update) =>
        failSaves ? Promise.reject(new Error('killed')) : characters.saveState(update),
    };

    async function start(): Promise<RoomHarness> {
      const inventory = createInventoryRepository(db, inventoryRulesOf(QUEST_CONTENT));
      const harness = await startRoomServer(() =>
        testDeps({
          content: QUEST_CONTENT,
          tokens,
          characters: flaky,
          quests,
          inventory: {
            ...inventory,
            apply: async (input) => {
              const result = await inventory.apply(input);
              if (applyDelayMs > 0) await new Promise((r) => setTimeout(r, applyDelayMs));
              return result;
            },
          },
        }),
      );
      return { ...harness, tokens };
    }

    async function expectPaidOnce(character: CharacterRecord): Promise<void> {
      await eventually(async () => {
        const stored = await characters.findOwned(character.accountId, character.id);
        expect(stored).toMatchObject({ level: 1, xp: TALK_XP, sp: 3 });
        expect(await quests.load(character.id, SINCE)).toEqual({
          active: [],
          done: [TALK],
          contractsDone: [],
          unpaid: [],
        });
      });
      const [verdict] = (await inventoryAdmin.verify(character.id)).characters;
      expect(verdict).toMatchObject({ ok: true, mismatches: [] });
      const rewards = (await ledgerOf(character.id)).filter((r) => r.reason === 'quest_reward');
      expect(new Set(rewards.map((row) => row.txId)).size).toBe(1);
    }

    it('the server is killed between the commit and the save: XP once at the next join', async () => {
      const character = await newCharacter();
      let harness = await start();
      try {
        const a = await enterOpen(harness, character);
        await readyTalk(a);
        failSaves = true;
        await turnInTalk(a);
        await harness.colyseus.shutdown();
        expect((await quests.load(character.id, SINCE)).unpaid).toHaveLength(1);
        failSaves = false;
        harness = await start();
        const b = await enterOpen(harness, character);
        await eventually(() => expect(completions(b)).toHaveLength(1));
        expect(progressOf(b)?.xp).toBe(TALK_XP);
        await expectPaidOnce(character);
        await b.room.leave();
        const c = await enterOpen(harness, character);
        expect(completions(c)).toEqual([]);
        await expectPaidOnce(character);
      } finally {
        failSaves = false;
        await harness.colyseus.shutdown();
      }
    }, 30_000);

    it('leaves in the middle of the transaction and is back at once: XP once', async () => {
      const character = await newCharacter();
      const harness = await start();
      try {
        const a = await enterOpen(harness, character);
        await readyTalk(a);
        applyDelayMs = 400;
        a.room.send('quest_turn_in', { npcId: TRADER, questId: TALK });
        await new Promise((resolve) => setTimeout(resolve, 200));
        const left = a.room.leave();
        const b = await enterOpen(harness, character);
        await left;
        await eventually(() => expect(completions(b)).toHaveLength(1));
        await expectPaidOnce(character);
      } finally {
        applyDelayMs = 0;
        await harness.colyseus.shutdown();
      }
    }, 30_000);
  });
});
