/**
 * M4.11 character deletion on PostgreSQL (ADR 0042, docs/milestones/M4.11.md §8.1–§8.2, §8.7): the
 * migration 0013 (partial unique index of live name keys), the Drizzle soft delete (live-only list,
 * lookups and limit, account + character row locks, hotbar rows removed, items and ledger kept),
 * concurrent create + delete of one account, the telemetry helpers and the operator lookups of the
 * inventory and moderation CLIs (live character first, deleted ones marked). Needs a disposable
 * PostgreSQL: `DATABASE_URL=postgres://... pnpm --filter @ronnage/server test`.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { characterNameKey } from '@ronnage/shared';
import { eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AccountRepository } from '../src/auth/types';
import type { HotbarRepository } from '../src/characters/hotbars';
import type { CharacterRepository, NewCharacterInput } from '../src/characters/types';
import type { InventoryAdminRepository, InventoryRepository } from '../src/inventory/types';
import type { ModerationAdminRepository } from '../src/moderation/types';
import {
  createAccountRepository,
  createCharacterRepository,
  createDatabase,
  createHotbarRepository,
  createInventoryAdminRepository,
  createInventoryRepository,
  createModerationRepository,
  type Database,
  schema,
} from '../src/persistence';
import { CASE_KIT, CASE_RULES } from './inventory-repository-cases';
import { testEmail } from './support-http';

const url = process.env.DATABASE_URL;
const migrationsDir = fileURLToPath(new URL('../drizzle', import.meta.url));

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

/** A random letters-only character name (unique across runs). */
function randomName(prefix = 'Mazana'): string {
  const letters = 'abcdefghijklmnopqrstuvwxyz';
  let suffix = '';
  for (const byte of randomBytes(8)) suffix += letters[byte % letters.length];
  return `${prefix}${suffix}`;
}

describe.skipIf(!url)('character deletion on PostgreSQL', () => {
  let database: Database;
  let accounts: AccountRepository;
  let characters: CharacterRepository;
  let hotbars: HotbarRepository;
  let inventory: InventoryRepository;
  let inventoryAdmin: InventoryAdminRepository;
  let moderation: ModerationAdminRepository;
  const createdAccounts: string[] = [];

  beforeAll(async () => {
    database = createDatabase(url ?? '');
    await database.migrate(migrationsDir);
    accounts = createAccountRepository(database.db);
    characters = createCharacterRepository(database.db);
    hotbars = createHotbarRepository(database.db);
    inventory = createInventoryRepository(database.db, CASE_RULES);
    inventoryAdmin = createInventoryAdminRepository(database.db);
    moderation = createModerationRepository(database.db);
  });
  afterAll(async () => {
    // Characters and items cascade with the account; the append-only ledger stays (no FK).
    if (createdAccounts.length > 0) {
      await database.db.delete(schema.account).where(inArray(schema.account.id, createdAccounts));
    }
    await database.close();
  });

  async function newAccount(): Promise<string> {
    const created = await accounts.create({ email: testEmail('dbdelete'), passwordHash: 'x' });
    if (!created.ok) throw new Error('account not created');
    createdAccounts.push(created.account.id);
    return created.account.id;
  }

  function input(accountId: string, name = randomName()): NewCharacterInput {
    return {
      accountId,
      name,
      nameKey: characterNameKey(name),
      classId: 'class.warden',
      zoneId: 'zone.test',
      x: 1,
      z: 2,
      hp: 10,
      mp: 5,
    };
  }

  async function create(accountId: string, name?: string, max = 3) {
    const created = await characters.create(input(accountId, name), max);
    if (!created.ok) throw new Error(`character not created: ${created.reason}`);
    return created;
  }

  it('migration 0013: deleted_at column and the partial unique index of live name keys', async () => {
    const result = await database.db.execute<{ indexdef: string }>(
      sql`SELECT indexdef FROM pg_indexes WHERE tablename = 'character' AND indexname IN ('character_name_key_uq', 'character_name_key_live_uq')`,
    );
    const defs = result.rows.map((row) => row.indexdef);
    expect(defs).toHaveLength(1);
    expect(defs[0]).toMatch(
      /UNIQUE INDEX character_name_key_live_uq .*WHERE \(deleted_at IS NULL\)/,
    );

    // Two live rows with one name key are refused; a live + a deleted one are fine.
    const accountId = await newAccount();
    const name = randomName('Dvojce');
    const first = await create(accountId, name);
    const duplicate = {
      accountId,
      name,
      nameKey: characterNameKey(name),
      classId: 'class.warden',
      zoneId: 'zone.test',
      x: 0,
      z: 0,
      hp: 1,
      mp: 1,
    };
    let error: unknown;
    try {
      await database.db.insert(schema.character).values(duplicate);
    } catch (caught) {
      error = caught;
    }
    expect(sqlState(error)).toBe('23505');
    await database.db
      .update(schema.character)
      .set({ deletedAt: new Date() })
      .where(eq(schema.character.id, first.character.id));
    await database.db.insert(schema.character).values(duplicate);
    await database.db.insert(schema.character).values({ ...duplicate, deletedAt: new Date() });
  });

  it('soft delete: gone from list/findOwned/limit, name reusable, history kept, telemetry helpers', async () => {
    const accountId = await newAccount();
    const first = await create(accountId);
    expect(first.firstOfAccount).toBe(true);
    const second = await create(accountId);
    const third = await create(accountId);
    expect(second.firstOfAccount).toBe(false);
    expect(await characters.create(input(accountId), 3)).toEqual({
      ok: false,
      reason: 'limit_reached',
    });

    // Items + ledger rows (starter kit) and a stored bar for the first character.
    const id = first.character.id;
    expect(await inventory.load(id, CASE_KIT)).not.toBeNull();
    await hotbars.save(id, [{ type: 'action', id: 'attack' }, null], 5);
    expect((await hotbars.load(id)).rows).toHaveLength(2);
    const ledgerBefore = await database.db
      .select()
      .from(schema.itemLedger)
      .where(eq(schema.itemLedger.characterId, id));
    expect(ledgerBefore.length).toBeGreaterThan(0);

    let seen: string | null = null;
    const deleted = await characters.softDelete(accountId, id, (record) => {
      seen = record.name;
      return 'ok';
    });
    expect(seen).toBe(first.character.name);
    expect(deleted.ok).toBe(true);
    if (deleted.ok) expect(deleted.character.version).toBe(first.character.version + 1);

    const [row] = await database.db
      .select()
      .from(schema.character)
      .where(eq(schema.character.id, id));
    expect(row?.deletedAt).toBeInstanceOf(Date);
    expect((await characters.listByAccount(accountId)).map((c) => c.id)).toEqual([
      second.character.id,
      third.character.id,
    ]);
    expect(await characters.findOwned(accountId, id)).toBeNull();
    expect((await hotbars.load(id)).rows).toEqual([]);
    const itemsAfter = await database.db
      .select()
      .from(schema.itemInstance)
      .where(eq(schema.itemInstance.characterId, id));
    expect(itemsAfter.length).toBe(CASE_KIT.length);
    const ledgerAfter = await database.db
      .select()
      .from(schema.itemLedger)
      .where(eq(schema.itemLedger.characterId, id));
    expect(ledgerAfter).toEqual(ledgerBefore);
    const [verified] = (await inventoryAdmin.verify(id)).characters;
    expect(verified).toMatchObject({ ok: true, character: { id } });
    expect(verified?.character.deletedAt).toBeInstanceOf(Date);

    // The name is free again; the third live slot too; never the account's first character.
    const reused = await create(accountId, first.character.name);
    expect(reused.firstOfAccount).toBe(false);
    expect(await characters.firstCharacterIdOfAccount(accountId)).toBe(id);
    expect(await characters.firstCharacterIdOfAccount(randomUUID())).toBeNull();
    expect(await characters.firstCharacterIdOfAccount('junk')).toBeNull();

    // Operator lookups by name: the live character first, a UUID finds the deleted row.
    const byName = await inventoryAdmin.findCharacter(first.character.name.toUpperCase());
    expect(byName).toMatchObject({ id: reused.character.id, deletedAt: null });
    const byId = await inventoryAdmin.findCharacter(id);
    expect(byId?.id).toBe(id);
    expect(byId?.deletedAt).toBeInstanceOf(Date);
    expect(
      await moderation.resolveTarget({ kind: 'character', name: first.character.name }),
    ).toEqual({ accountId, label: first.character.name, characterId: reused.character.id });

    // Deleting the reused one too: the lookups fall back to the most recently deleted row.
    expect((await characters.softDelete(accountId, reused.character.id, () => 'ok')).ok).toBe(true);
    expect((await inventoryAdmin.findCharacter(first.character.name))?.id).toBe(
      reused.character.id,
    );
    expect(
      await moderation.resolveTarget({ kind: 'character', name: first.character.name }),
    ).toEqual({
      accountId,
      label: `${first.character.name} (deleted)`,
      characterId: reused.character.id,
    });
  });

  it('last played: null for a new row, the time of the save after the zone saved it', async () => {
    const accountId = await newAccount();
    const { character: record } = await create(accountId);
    expect(record.lastPlayedAt).toBeNull();
    expect((await characters.listByAccount(accountId))[0]?.lastPlayedAt).toBeNull();
    const saved = await characters.saveState({
      characterId: record.id,
      expectedVersion: record.version,
      zoneId: record.zoneId,
      x: 1,
      z: 2,
      heading: 0,
      hp: 10,
      mp: 5,
      leftWorld: false,
    });
    expect(saved.ok).toBe(true);
    const [after] = await characters.listByAccount(accountId);
    expect(after?.lastPlayedAt?.getTime()).toBeGreaterThan(record.createdAt.getTime());
  });

  it('not_found for foreign, unknown, malformed and deleted ids; refusals keep the row', async () => {
    const accountId = await newAccount();
    const other = await newAccount();
    const created = await create(accountId);
    const id = created.character.id;
    let calls = 0;
    const decide = () => {
      calls += 1;
      return 'ok' as const;
    };
    const notFound = { ok: false, reason: 'not_found' };
    expect(await characters.softDelete(other, id, decide)).toEqual(notFound);
    expect(await characters.softDelete(accountId, randomUUID(), decide)).toEqual(notFound);
    expect(await characters.softDelete(accountId, 'junk', decide)).toEqual(notFound);
    expect(await characters.softDelete(randomUUID(), id, decide)).toEqual(notFound);
    expect(calls).toBe(0);

    for (const reason of ['confirm_mismatch', 'online'] as const) {
      expect(await characters.softDelete(accountId, id, () => reason)).toEqual({
        ok: false,
        reason,
      });
    }
    expect(await characters.findOwned(accountId, id)).not.toBeNull();
    expect((await characters.softDelete(accountId, id, decide)).ok).toBe(true);
    expect(await characters.softDelete(accountId, id, decide)).toEqual(notFound);
    expect(calls).toBe(1);
  });

  it('a concurrent delete and creates of one account serialise (the live limit stays true)', async () => {
    const accountId = await newAccount();
    const a = await create(accountId);
    await create(accountId);
    await create(accountId);
    // At the limit: one delete races three creates. The delete frees exactly one slot, so at most
    // one create may win, and the account never holds more than three live characters.
    const [deleted, ...creates] = await Promise.all([
      characters.softDelete(accountId, a.character.id, () => 'ok'),
      characters.create(input(accountId), 3),
      characters.create(input(accountId), 3),
      characters.create(input(accountId), 3),
    ]);
    expect(deleted.ok).toBe(true);
    expect(creates.filter((c) => c.ok).length).toBeLessThanOrEqual(1);
    for (const c of creates) {
      if (!c.ok) expect(c.reason).toBe('limit_reached');
    }
    const live = await characters.listByAccount(accountId);
    expect(live.length).toBe(2 + creates.filter((c) => c.ok).length);
    expect(live.length).toBeLessThanOrEqual(3);
  });
});
