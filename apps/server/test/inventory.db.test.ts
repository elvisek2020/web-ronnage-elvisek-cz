/**
 * M5 inventory on PostgreSQL (docs/milestones/M5.md §6.1, §6.2, §12.1, ADR 0027/0028): the Drizzle
 * InventoryService against the shared contract cases, migration 0007 (columns, checks, the
 * append-only ledger trigger), `db_error` without throwing, the admin repository behind the CLI,
 * loot claim housekeeping and the operator CLI end to end (the real entry point through tsx).
 * Needs a disposable PostgreSQL: `DATABASE_URL=postgres://... pnpm --filter @ronnage/server test`.
 */
import { spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { characterNameKey } from '@ronnage/shared';
import { asc, eq, inArray, sql } from 'drizzle-orm';
import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AccountRepository } from '../src/auth/types';
import {
  LEDGER_REASONS,
  type InventoryAdminRepository,
  type InventoryOp,
  type InventoryRepository,
} from '../src/inventory/types';
import { createAccountRepository, createDatabase, type Database, schema } from '../src/persistence';
import {
  createInventoryAdminRepository,
  createInventoryRepository,
  createLootClaimRepository,
} from '../src/persistence/inventory';
import {
  CASE_KIT,
  CASE_RULES,
  caseLootKey,
  describeInventoryRepository,
} from './inventory-repository-cases';
import { testEmail } from './support-http';

const url = process.env.DATABASE_URL;
const migrationsDir = fileURLToPath(new URL('../drizzle', import.meta.url));
const SERVER_DIR = fileURLToPath(new URL('..', import.meta.url));

/** SQLSTATE of a pg error, also when drizzle wrapped it (`cause`). */
function sqlState(error: unknown): string | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && typeof current === 'object' && current !== null; depth++) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === 'string') return code;
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('expected the promise to reject');
}

/** A random letters-only character name (unique across runs). */
function randomName(prefix = 'Truhla'): string {
  const letters = 'abcdefghijklmnopqrstuvwxyz';
  let suffix = '';
  for (const byte of randomBytes(8)) suffix += letters[byte % letters.length];
  return `${prefix}${suffix}`;
}

describe.skipIf(!url)('inventory on PostgreSQL', () => {
  let database: Database;
  let accounts: AccountRepository;
  let repo: InventoryRepository;
  let admin: InventoryAdminRepository;

  beforeAll(async () => {
    database = createDatabase(url ?? '');
    await database.migrate(migrationsDir);
    accounts = createAccountRepository(database.db);
    repo = createInventoryRepository(database.db, CASE_RULES);
    admin = createInventoryAdminRepository(database.db);
  });
  /**
   * Accounts made by this file. Some cases tamper with rows on purpose (verify), so they are
   * deleted afterwards (characters and items cascade, the append-only ledger stays): otherwise
   * `inventory verify` on a shared dev database would keep failing on test leftovers and hide a
   * real drift.
   */
  const createdAccounts: string[] = [];
  afterAll(async () => {
    if (createdAccounts.length > 0) {
      await database.db.delete(schema.account).where(inArray(schema.account.id, createdAccounts));
    }
    await database.close();
  });

  async function newCharacter(name = randomName()): Promise<string> {
    const created = await accounts.create({ email: testEmail('dbinv'), passwordHash: 'x' });
    if (!created.ok) throw new Error('account not created');
    createdAccounts.push(created.account.id);
    const [row] = await database.db
      .insert(schema.character)
      .values({
        accountId: created.account.id,
        name,
        nameKey: characterNameKey(name),
        classId: 'class.warden',
        zoneId: 'zone.test',
        x: 1,
        z: 2,
        hp: 10,
        mp: 5,
      })
      .returning({ id: schema.character.id });
    if (!row) throw new Error('character not created');
    return row.id;
  }

  async function ledgerRows(characterId: string) {
    return database.db
      .select()
      .from(schema.itemLedger)
      .where(eq(schema.itemLedger.characterId, characterId))
      .orderBy(asc(schema.itemLedger.id));
  }

  describeInventoryRepository('Drizzle InventoryRepository (contract cases)', () =>
    Promise.resolve({
      repo,
      newCharacter: () => newCharacter(),
      missingCharacter: () => Promise.resolve(randomUUID()),
      async ledgerOf(characterId) {
        const rows = await ledgerRows(characterId);
        return rows.map((row) => ({
          txId: row.txId,
          reason: row.reason,
          sourceRef: row.sourceRef,
          op: row.op,
          instanceId: row.instanceId,
          itemId: row.itemId,
          qtyDelta: row.qtyDelta,
          currencyDelta: row.currencyDelta,
          fromSlot: row.fromSlot,
          toSlot: row.toSlot,
        }));
      },
      async isClaimed(lootKey) {
        const rows = await database.db
          .select({ key: schema.lootClaim.lootKey })
          .from(schema.lootClaim)
          .where(eq(schema.lootClaim.lootKey, lootKey));
        return rows.length === 1;
      },
      async answerOf(characterId) {
        const { answer, answerRank } = schema.character;
        const [row] = await database.db
          .select({ answer, rank: answerRank })
          .from(schema.character)
          .where(eq(schema.character.id, characterId));
        return row ?? null;
      },
    }),
  );

  it('a candle leaves a rank that is paid for as it is, also one of P6 that is closed (migration 0025)', async () => {
    const id = await newCharacter();
    const bag = (await repo.load(id, CASE_KIT))!;
    const row = eq(schema.character.id, id);
    await database.db.update(schema.character).set({ answer: 'stay', answerRank: 5 }).where(row);
    const herb = bag.items.find(({ itemId }) => itemId === 'item.test_herb')!;
    const burned = await repo.apply({
      ...{ characterId: id, reason: 'use', expectedRevision: bag.revision, answer: 'go' },
      ops: [{ op: 'remove', instanceId: herb.instanceId, qty: 1 }],
    });
    expect(burned).toMatchObject({ ok: true });
    const { answer, answerRank } = schema.character;
    expect(
      await database.db.select({ answer, answerRank }).from(schema.character).where(row),
    ).toEqual([{ answer: 'go', answerRank: 5 }]);
    const seventh = database.db.update(schema.character).set({ answerRank: 7 }).where(row);
    expect(sqlState(await rejection(seventh))).toBe('23514');
  });

  describe('migration 0007 and the schema', () => {
    it('item_ledger is append-only: UPDATE, DELETE and TRUNCATE fail (SQLSTATE 42501)', async () => {
      const id = await newCharacter();
      await repo.load(id, CASE_KIT);
      const update = await rejection(
        database.db
          .update(schema.itemLedger)
          .set({ qtyDelta: 99 })
          .where(eq(schema.itemLedger.characterId, id)),
      );
      expect(sqlState(update)).toBe('42501');
      const del = await rejection(
        database.db.delete(schema.itemLedger).where(eq(schema.itemLedger.characterId, id)),
      );
      expect(sqlState(del)).toBe('42501');
      const truncate = await rejection(database.db.execute(sql`TRUNCATE item_ledger`));
      expect(sqlState(truncate)).toBe('42501');
      expect(await ledgerRows(id)).toHaveLength(2);
    });

    it('applies the character defaults and checks (currency >= 0, qty >= 1, slot format)', async () => {
      const id = await newCharacter();
      const [row] = await database.db
        .select({
          currency: schema.character.currency,
          inventoryVersion: schema.character.inventoryVersion,
          starterKitAt: schema.character.starterKitAt,
        })
        .from(schema.character)
        .where(eq(schema.character.id, id));
      expect(row).toEqual({ currency: 0, inventoryVersion: 0, starterKitAt: null });
      expect(
        sqlState(
          await rejection(
            database.db
              .update(schema.character)
              .set({ currency: -1 })
              .where(eq(schema.character.id, id)),
          ),
        ),
      ).toBe('23514');
      const insert = (slot: string, qty = 1) =>
        database.db.insert(schema.itemInstance).values({
          characterId: id,
          itemId: 'item.test_pelt',
          qty,
          slot,
          createdReason: 'gm_grant',
        });
      for (const slot of ['bag:01', 'bag:100', 'equip:ring', 'tmp:', 'pocket']) {
        expect(sqlState(await rejection(insert(slot))), slot).toBe('23514');
      }
      expect(sqlState(await rejection(insert('bag:3', 0)))).toBe('23514');
      await insert('bag:3');
      expect(sqlState(await rejection(insert('bag:3')))).toBe('23505');
    });

    it('0014: the ledger accepts every known reason and refuses any other (M6)', async () => {
      const id = await newCharacter();
      const insert = (reason: string) =>
        database.db.insert(schema.itemLedger).values({
          txId: randomUUID(),
          characterId: id,
          reason: reason as (typeof LEDGER_REASONS)[number],
          op: 'currency', // moves nothing: other cases sum the same ledger
        });
      expect(LEDGER_REASONS).toEqual(
        expect.arrayContaining(['shop_buy', 'shop_sell', 'shop_buyback', 'quest_reward']),
      );
      for (const reason of LEDGER_REASONS) await insert(reason);
      expect(sqlState(await rejection(insert('shop_gift')))).toBe('23514');
      expect(await ledgerRows(id)).toHaveLength(LEDGER_REASONS.length);
    });

    it('deleting a character cascades its items; the ledger outlives it', async () => {
      const id = await newCharacter();
      await repo.load(id, CASE_KIT);
      await database.db.delete(schema.character).where(eq(schema.character.id, id));
      const items = await database.db
        .select()
        .from(schema.itemInstance)
        .where(eq(schema.itemInstance.characterId, id));
      expect(items).toEqual([]);
      expect(await ledgerRows(id)).toHaveLength(2);
      expect(await repo.load(id, CASE_KIT)).toBeNull();
    });

    it('apply never touches character.version and updates updated_at of changed rows', async () => {
      const id = await newCharacter();
      const loaded = await repo.load(id, CASE_KIT);
      const herb = loaded?.items.find((item) => item.itemId === 'item.test_herb');
      if (!herb) throw new Error('kit missing');
      const versionOf = async () =>
        (
          await database.db
            .select({ version: schema.character.version, inv: schema.character.inventoryVersion })
            .from(schema.character)
            .where(eq(schema.character.id, id))
        )[0];
      expect(await versionOf()).toEqual({ version: 1, inv: 1 });
      await repo.apply({
        characterId: id,
        reason: 'loot',
        expectedRevision: 1,
        ops: [{ op: 'add', instanceId: herb.instanceId, qty: 1 }],
      });
      expect(await versionOf()).toEqual({ version: 1, inv: 2 });
      const [row] = await database.db
        .select()
        .from(schema.itemInstance)
        .where(eq(schema.itemInstance.id, herb.instanceId));
      expect(row?.qty).toBe(3);
      expect(row?.createdReason).toBe('starter_kit');
      expect(row && row.updatedAt.getTime()).toBeGreaterThanOrEqual(row?.createdAt.getTime() ?? 0);
    });
  });

  describe('failures', () => {
    it('a database error answers db_error, logs it with the character id and never throws', async () => {
      const lines: Record<string, unknown>[] = [];
      const logger = pino(
        { level: 'trace' },
        { write: (chunk: string) => void lines.push(JSON.parse(chunk) as Record<string, unknown>) },
      );
      const failing = createInventoryRepository(database.db, CASE_RULES, { logger });
      const id = await newCharacter();
      await failing.load(id, []);
      // An item id the DB accepts but a qty the CHECK refuses cannot come out of
      // applyInventoryOps; force a DB error with a ledger reason the CHECK refuses instead.
      const lootKey = caseLootKey();
      const result = await failing.apply({
        characterId: id,
        reason: 'not_a_reason' as never,
        expectedRevision: 0,
        ops: [{ op: 'currency', delta: 5 }],
        lootKey,
      });
      expect(result).toEqual({ ok: false, reason: 'db_error' });
      expect(await failing.load(id, [])).toEqual({ revision: 0, currency: 0, items: [] });
      const error = lines.find((line) => line.msg === 'inventory transaction failed');
      expect(error).toMatchObject({ level: 50, characterId: id, component: 'inventory' });
      expect(error).toMatchObject({ err: { code: '23514' } });
      // Bound query parameters (the loot key, ids) never reach the log.
      expect(JSON.stringify(lines)).not.toContain(lootKey);
    });

    it('a malformed character id is not_found (load → null), not a database error', async () => {
      expect(await repo.load('not-a-uuid', CASE_KIT)).toBeNull();
      expect(
        await repo.apply({
          characterId: 'not-a-uuid',
          reason: 'loot',
          expectedRevision: 0,
          ops: [{ op: 'currency', delta: 1 }],
        }),
      ).toEqual({ ok: false, reason: 'not_found' });
    });
  });

  describe('admin repository (CLI)', () => {
    it('findCharacter by id or case-insensitive name; snapshot without granting the kit', async () => {
      const name = randomName('Pokladna');
      const id = await newCharacter(name);
      expect(await admin.findCharacter(id)).toEqual({
        id,
        name,
        classId: 'class.warden',
        level: 1,
        deletedAt: null, // M4.11
      });
      expect((await admin.findCharacter(name.toUpperCase()))?.id).toBe(id);
      expect(await admin.findCharacter(randomUUID())).toBeNull();
      expect(await admin.findCharacter('   ')).toBeNull();
      expect(await admin.snapshot(id)).toEqual({ revision: 0, currency: 0, items: [] });
      expect(await admin.snapshot(randomUUID())).toBeNull();
      // The snapshot did not grant the kit: the first real load still does.
      expect((await repo.load(id, CASE_KIT))?.items).toHaveLength(2);
    });

    it('ledger: newest first, limited', async () => {
      const id = await newCharacter();
      await repo.load(id, CASE_KIT);
      await repo.apply({
        characterId: id,
        reason: 'gm_grant',
        expectedRevision: 1,
        ops: [{ op: 'currency', delta: 7 }],
        sourceRef: 'gm:1',
      });
      const rows = await admin.ledger(id, 2);
      expect(rows).toHaveLength(2);
      expect(rows[0]).toMatchObject({
        op: 'currency',
        currencyDelta: 7,
        reason: 'gm_grant',
        sourceRef: 'gm:1',
        characterId: id,
      });
      expect(rows[0]?.createdAt).toBeInstanceOf(Date);
      expect((rows[0]?.id ?? 0) > (rows[1]?.id ?? 0)).toBe(true);
      expect(await admin.ledger(id, 100)).toHaveLength(3);
      expect(await admin.ledger('bad', 10)).toEqual([]);
      // M6: only one reason.
      expect((await admin.ledger(id, 100, 'gm_grant')).map((row) => row.currencyDelta)).toEqual([
        7,
      ]);
      expect(await admin.ledger(id, 100, 'shop_buy')).toEqual([]);
    });

    it('economy: money per reason and shop items since a date (M6)', async () => {
      // Other test files write to the same ledger at the same time: compare what this case added.
      const since = new Date(Date.now() - 60_000);
      const item = `item.test_economy_${randomBytes(4).toString('hex')}`;
      const before = await admin.economy(since);
      const id = await newCharacter();
      await repo.load(id, []);
      const step = (
        reason: 'gm_grant' | 'shop_buy' | 'shop_sell' | 'shop_buyback',
        expectedRevision: number,
        ops: InventoryOp[],
      ) => repo.apply({ characterId: id, reason, expectedRevision, ops, sourceRef: 'npc.test' });
      await step('gm_grant', 0, [{ op: 'currency', delta: 500 }]);
      const bought = await step('shop_buy', 1, [
        { op: 'create', itemId: item, qty: 1, slot: 'bag:0' },
        { op: 'currency', delta: -300 },
      ]);
      if (!bought.ok) throw new Error('purchase failed');
      const instanceId = bought.created[0]?.instanceId ?? '';
      await step('shop_sell', 2, [
        { op: 'remove', instanceId, qty: 1 },
        { op: 'currency', delta: 60 },
      ]);
      await step('shop_buyback', 3, [
        { op: 'create', itemId: item, qty: 1, slot: 'bag:0' },
        { op: 'currency', delta: -60 },
      ]);
      const after = await admin.economy(since);
      const flow = (from: typeof after, reason: string) =>
        from.flows.find((f) => f.reason === reason) ?? { in: 0, out: 0, transactions: 0 };
      // `>=`: a parallel test may trade too.
      expect(flow(after, 'shop_buy').out - flow(before, 'shop_buy').out).toBeGreaterThanOrEqual(
        300,
      );
      expect(flow(after, 'shop_sell').in - flow(before, 'shop_sell').in).toBeGreaterThanOrEqual(60);
      expect(flow(after, 'shop_buyback').out).toBeGreaterThanOrEqual(60);
      expect(flow(after, 'shop_buy').in).toBe(0);
      expect(after.items.filter((i) => i.itemId === item)).toEqual([
        { reason: 'shop_buy', itemId: item, qty: 1, transactions: 1 },
        { reason: 'shop_buyback', itemId: item, qty: 1, transactions: 1 },
        { reason: 'shop_sell', itemId: item, qty: 1, transactions: 1 },
      ]);
      const future = await admin.economy(new Date(Date.now() + 3_600_000));
      expect(future).toEqual({ flows: [], items: [], bots: null });
    });

    it('verify: ok after real transactions, mismatch after a tampered row', async () => {
      const id = await newCharacter();
      await repo.load(id, CASE_KIT);
      await repo.apply({
        characterId: id,
        reason: 'loot',
        expectedRevision: 1,
        ops: [{ op: 'currency', delta: 40 }],
      });
      const [ok] = (await admin.verify(id)).characters;
      expect(ok).toMatchObject({ ok: true, mismatches: [], character: { id } });
      // Tamper outside the service (what verify exists to catch).
      await database.db
        .update(schema.itemInstance)
        .set({ qty: 9 })
        .where(eq(schema.itemInstance.characterId, id));
      await database.db
        .update(schema.character)
        .set({ currency: 41 })
        .where(eq(schema.character.id, id));
      const [bad] = (await admin.verify(id)).characters;
      expect(bad?.ok).toBe(false);
      expect(bad?.mismatches).toEqual([
        { itemId: 'item.test_herb', ledger: 2, held: 9 },
        { itemId: 'item.test_sword', ledger: 1, held: 9 },
        { itemId: '$currency', ledger: 40, held: 41 },
      ]);
      const all = (await admin.verify()).characters;
      expect(all.find((result) => result.character.id === id)?.ok).toBe(false);
      expect((await admin.verify(randomUUID())).characters).toEqual([]);
    });

    it('verify without an argument also checks characters with no ledger rows at all', async () => {
      const items = await newCharacter();
      const coins = await newCharacter();
      // Written outside the InventoryService: no ledger rows exist for these characters.
      await database.db.insert(schema.itemInstance).values({
        characterId: items,
        itemId: 'item.test_sword',
        qty: 1,
        slot: 'bag:5',
        createdReason: 'gm_grant',
      });
      await database.db
        .update(schema.character)
        .set({ currency: 5000 })
        .where(eq(schema.character.id, coins));
      const all = (await admin.verify()).characters;
      expect(all.find((result) => result.character.id === items)).toMatchObject({
        ok: false,
        mismatches: [{ itemId: 'item.test_sword', ledger: 0, held: 1 }],
      });
      expect(all.find((result) => result.character.id === coins)).toMatchObject({
        ok: false,
        mismatches: [{ itemId: '$currency', ledger: 0, held: 5000 }],
      });
    });
  });

  describe('loot claim housekeeping', () => {
    it('deletes claims older than the cut-off only', async () => {
      const id = await newCharacter();
      const oldKey = caseLootKey(1);
      const freshKey = caseLootKey(2);
      await database.db.insert(schema.lootClaim).values([
        {
          lootKey: oldKey,
          characterId: id,
          txId: randomUUID(),
          createdAt: new Date(Date.UTC(2001, 0, 1)),
        },
        { lootKey: freshKey, characterId: id, txId: randomUUID() },
      ]);
      const deleted = await createLootClaimRepository(database.db).deleteOlderThan(
        new Date(Date.UTC(2002, 0, 1)),
      );
      expect(deleted).toBeGreaterThanOrEqual(1);
      const keys = (
        await database.db
          .select({ key: schema.lootClaim.lootKey })
          .from(schema.lootClaim)
          .where(eq(schema.lootClaim.characterId, id))
      ).map((row) => row.key);
      expect(keys).toEqual([freshKey]);
    });
  });

  describe('operator CLI (tsx, real database)', () => {
    const runCli = (args: readonly string[]) =>
      spawnSync('node_modules/.bin/tsx', ['src/cli/inventory.ts', ...args], {
        cwd: SERVER_DIR,
        env: { ...process.env, DATABASE_URL: url ?? '', CONTENT_BUNDLE: '/nonexistent.json' },
        encoding: 'utf8',
        timeout: 60_000,
      });

    it('show, ledger --json and verify against the database', async () => {
      const name = randomName('Vak');
      const id = await newCharacter(name);
      await repo.load(id, CASE_KIT);
      const show = runCli(['show', name]);
      expect(show.status, show.stderr).toBe(0);
      expect(show.stdout).toContain(name);
      expect(show.stdout).toContain('item.test_sword');
      expect(show.stdout).toContain('item.test_herb');

      const ledger = runCli(['ledger', id, '--json', '--limit', '5']);
      expect(ledger.status, ledger.stderr).toBe(0);
      const parsed = JSON.parse(ledger.stdout) as Array<{ reason: string }>;
      expect(parsed.map((row) => row.reason)).toEqual(['starter_kit', 'starter_kit']);

      const economy = runCli(['economy', '--since', '1h', '--json']);
      expect(economy.status, economy.stderr).toBe(0);
      expect(JSON.parse(economy.stdout)).toHaveProperty('sinkRatio');

      const verify = runCli(['verify', name]);
      expect(verify.status, verify.stderr).toBe(0);
      expect(verify.stdout).toMatch(/ok/i);

      const missing = runCli(['show', randomName('Nikdo')]);
      expect(missing.status).toBe(1);
      expect(runCli(['bogus']).status).toBe(2);
    });
  });
});
