/**
 * G1 (ADR 0098): GuestRepository on PostgreSQL with the shared cases, what the removal of a guest leaves behind, and `inventory economy` without
 * guests. In a database of its own, because the cases count every guest there is.
 * Needs a disposable PostgreSQL: `DATABASE_URL=postgres://... pnpm --filter @ronnage/server test`.
 */
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createAccountRepository,
  createAccountSettingsRepository,
  createCharacterRepository,
  createDatabase,
  createEmailVerificationRepository,
  createGuestRepository,
  createInventoryAdminRepository,
  createInventoryRepository,
  createSessionRepository,
  type Database,
  schema,
} from '../src/persistence';
import { setting } from './account-settings-cases';
import {
  describeGuestRepository,
  GUEST_START,
  later,
  newClaim,
  newGuest,
  newHash,
  ruleAt,
} from './guests-repository-cases';
import { CASE_KIT, CASE_RULES } from './inventory-repository-cases';
import { createOwnDatabase, MIGRATIONS_DIR, type OwnDatabase } from './support-db';

const url = process.env.DATABASE_URL;

/** Rows about a removed guest stay here: append only or cleaned by age, without a foreign key and with nothing personal. */
const KEPT = ['gm_audit', 'item_ledger', 'loot_claim'];

describe.skipIf(!url)('GuestRepository on PostgreSQL', () => {
  let own: OwnDatabase;
  let database: Database;
  const { account, character, emailVerificationToken, itemLedger, playerReport } = schema;

  const reportOn = async (targetAccountId: string, open: boolean) => {
    const { db } = database;
    const reporter = { email: `${randomUUID()}@ronnage.test`, passwordHash: 'x' };
    const [by] = await db.insert(account).values(reporter).returning({ id: account.id });
    if (!by) throw new Error('no reporter');
    await db.insert(playerReport).values({
      reporterAccountId: by.id,
      targetAccountId,
      targetName: 'Host',
      category: 'other',
      status: open ? 'new' : 'dismissed',
    });
  };
  const fresh = async () => {
    const { db } = database;
    await db.delete(account);
    const characters = createCharacterRepository(db);
    return {
      repo: createGuestRepository(db),
      accounts: createAccountRepository(db),
      characters,
      sessions: createSessionRepository(db),
      links: createEmailVerificationRepository(db),
      async played(characterId: string, level: number, at: Date) {
        const played = { level, updatedAt: at, lastSeenAt: at };
        await db.update(character).set(played).where(eq(character.id, characterId));
      },
      report: reportOn,
      async linksOf(accountId: string) {
        const rows = await db
          .select()
          .from(emailVerificationToken)
          .where(eq(emailVerificationToken.accountId, accountId));
        return rows.map(({ usedAt, claimEmail, claimPasswordHash }) => ({
          used: usedAt !== null,
          claims: [claimEmail, claimPasswordHash].filter((claim) => claim !== null),
        }));
      },
    };
  };

  beforeAll(async () => {
    own = await createOwnDatabase(url ?? '', 'ronnage_guests');
    database = createDatabase(own.url);
    await database.migrate(MIGRATIONS_DIR);
  });
  afterAll(async () => {
    await database.close();
    await own.drop();
  });

  describeGuestRepository('cases', fresh);

  /** Every column that names an account or a character, and what a delete there does to it. */
  const columns = () =>
    own.query<{ table: string; column: string; onDelete: string | null }>(`
      select c.table_name as "table", c.column_name as "column",
        (select k.confdeltype::text from pg_constraint k
          join pg_attribute a on a.attrelid = k.conrelid and a.attnum = k.conkey[1]
          where k.contype = 'f' and k.conrelid = format('%I.%I', c.table_schema, c.table_name)::regclass
            and a.attname = c.column_name) as "onDelete"
      from information_schema.columns c
      join information_schema.tables t using (table_schema, table_name)
      where c.table_schema = 'public' and t.table_type = 'BASE TABLE' and c.data_type = 'uuid'
        and (c.column_name ~ '(account|character)_id$')
      order by 1, 2`);

  it('every table that names an account or a character lets a guest go or is one of the three kept', async () => {
    const found = await columns();
    expect(found.length).toBeGreaterThan(20);
    // `c` = cascade, `n` = set null. A new table needs one of them, or a reason to stand in `KEPT`.
    const without = found.filter(({ onDelete }) => onDelete !== 'c' && onDelete !== 'n');
    expect([...new Set(without.map(({ table }) => table))]).toEqual(KEPT);
  });

  it('nothing of a removed guest is left but in those three, and a player beside him keeps all', async () => {
    const { repo } = await fresh();
    const { db } = database;
    const guest = await newGuest(repo);
    const player = await newGuest(repo);
    expect(await repo.turn(player.id, newClaim(), later(0.5))).toBe('turned');

    const furnish = async (accountId: string, characterId: string, other: string) => {
      const inventory = createInventoryRepository(db, CASE_RULES);
      expect(await inventory.load(characterId, CASE_KIT)).not.toBeNull();
      const quest = { characterId, questId: 'quest.test' };
      await db.insert(schema.characterHotbar).values({ characterId, slot: 0, type: 'empty' });
      await db
        .insert(schema.characterDiscovery)
        .values({ characterId, zoneId: 'zone.test', kind: 'waystone', refId: 'stone' });
      await db.insert(schema.characterQuest).values(quest);
      await db
        .insert(schema.characterQuestDone)
        .values({ ...quest, xp: 1, sp: 1, txId: randomUUID() });
      await db.insert(schema.characterBuckle).values({ characterId, slot: 'head', step: 1 });
      const setting = { accountId, format: 1, data: {}, changedAt: GUEST_START };
      await db.insert(schema.accountSetting).values([
        { ...setting, section: 'controls' },
        { ...setting, section: 'fog', characterId },
      ]);
      const chests = await db
        .insert(schema.itemChest)
        .values([{ characterId }, { accountId }])
        .returning({ id: schema.itemChest.id });
      for (const { id: chestId } of chests) {
        await db.insert(schema.itemInstance).values({
          ...{ chestId, itemId: 'item.test_herb', qty: 1, slot: 'chest:0' },
          createdReason: 'loot',
        });
      }
      const block = { blockedName: 'Jiný', blockedNameKey: 'jiný' };
      await db
        .insert(schema.accountBlock)
        .values([{ ...block, accountId, blockedAccountId: other }]);
      await db.insert(schema.accountSanction).values({
        ...{ accountId, kind: 'mute' as const, createdByLabel: 'cli' },
        createdByAccountId: null,
      });
      await db.insert(schema.bugReport).values({
        ...{ accountId, characterId, description: 'x' },
        ...{ clientVersion: '1', serverVersion: '1' },
      });
      await db.insert(emailVerificationToken).values({
        ...{ tokenHash: newHash(), accountId, expiresAt: later(1) },
        ...{ claimEmail: 'x@ronnage.test', claimPasswordHash: 'x' },
      });
      await db
        .insert(schema.lootClaim)
        .values({ lootKey: `test:${characterId}`, characterId, txId: randomUUID() });
      await db.insert(schema.gmAudit).values({
        ...{ source: 'cli' as const, actorLabel: 'cli', command: 'mute' },
        ...{ targetAccountId: accountId, result: 'ok' },
      });
      await reportOn(accountId, false);
    };
    await furnish(guest.id, guest.character.id, player.id);
    await furnish(player.id, player.character.id, guest.id);

    /** Rows per table that name one of the ids. */
    const rowsOf = async (ids: string[]) => {
      const rows: Record<string, number> = {};
      for (const { table, column } of await columns()) {
        const text = `select count(*)::int as n from "${table}" where "${column}" = any($1::uuid[])`;
        const [row] = await own.query<{ n: number }>(text, [ids]);
        if (row && row.n > 0) rows[table] = (rows[table] ?? 0) + row.n;
      }
      return rows;
    };
    const his = [guest.id, guest.character.id];
    const theirs = [player.id, player.character.id];
    // Each blocked the other: both rows name him and go with him.
    const { account_block: blocks, ...before } = await rowsOf(theirs);
    expect(blocks).toBe(2);
    // Everything a guest can have was there: what is missing below was really removed.
    expect(Object.keys(await rowsOf(his)).length).toBeGreaterThanOrEqual(16);

    expect(await repo.remove(player.id, ruleAt(90))).toBe(false);
    expect(await repo.remove(guest.id, ruleAt(90))).toBe(true);
    expect(Object.keys(await rowsOf(his)).sort()).toEqual(KEPT);
    expect(await rowsOf(theirs)).toEqual(before);
    const things = await db.select().from(schema.itemInstance);
    const chests = await db.select().from(schema.itemChest);
    const chestIds = new Set(chests.map(({ id }) => id));
    for (const { characterId, chestId } of things) {
      expect(characterId === player.character.id || chestIds.has(chestId ?? '')).toBe(true);
    }
    expect(chests).toHaveLength(2);
  });

  it('things, chests, settings and the ledger are the same before and after the turn', async () => {
    const { repo, characters } = await fresh();
    const { db } = database;
    const inventory = createInventoryRepository(db, CASE_RULES);
    const admin = createInventoryAdminRepository(db);
    const settings = createAccountSettingsRepository(db);
    const { id, character: his } = await newGuest(repo);
    const gone = await newGuest(repo);
    for (const characterId of [his.id, gone.character.id]) {
      expect((await inventory.load(characterId, CASE_KIT))?.items).toHaveLength(CASE_KIT.length);
    }
    await settings.save(id, [
      setting({ section: 'controls' }),
      setting({ section: 'fog', characterId: his.id }),
    ]);
    const all = async () => ({
      characters: await characters.listByAccount(id),
      bag: await inventory.load(his.id, CASE_KIT),
      chests: await admin.chestsOf(his.id),
      settings: await settings.list(id),
      ledger: await admin.verify(his.id),
    });
    const before = await all();
    expect(before.ledger).toMatchObject({ ok: true, characters: [{ ok: true }] });
    expect(before.settings).toHaveLength(2);
    expect(await repo.turn(id, newClaim(), later(1))).toBe('turned');
    expect(await all()).toEqual(before);
    // The rows of a removed guest stay in the ledger and trouble nobody.
    expect(await repo.remove(gone.id, ruleAt(90))).toBe(true);
    expect(await admin.verify()).toMatchObject({ ok: true, characters: [{ ok: true }] });
  });

  it('economy: neither a guest nor a removed one, and who registered from his beginning', async () => {
    const { repo } = await fresh();
    const { db } = database;
    const admin = createInventoryAdminRepository(db);
    const since = new Date(Date.now() - 60_000);
    const soldBy = async () =>
      (await admin.economy(since)).flows.find(({ reason }) => reason === 'shop_sell')?.in ?? 0;
    const before = await soldBy();
    const [stays, goes, turns] = [await newGuest(repo), await newGuest(repo), await newGuest(repo)];
    const sums = [
      [stays, 1000],
      [goes, 200],
      [turns, 30],
    ] as const;
    const itemId = `item.guest_${randomUUID().slice(0, 8)}`;
    for (const [{ character: seller }, currencyDelta] of sums) {
      const row = { characterId: seller.id, reason: 'shop_sell' as const, sourceRef: 'npc.test' };
      await db.insert(itemLedger).values([
        { ...row, txId: randomUUID(), op: 'currency', currencyDelta },
        { ...row, txId: randomUUID(), op: 'qty', itemId, qtyDelta: -currencyDelta },
      ]);
    }
    expect(await soldBy()).toBe(before);
    expect(await repo.remove(goes.id, ruleAt(90))).toBe(true);
    expect(await repo.turn(turns.id, newClaim(), later(1))).toBe('turned');
    expect(await soldBy()).toBe(before + 30);
    const { items, bots } = await admin.economy(since);
    expect(items.filter((item) => item.itemId === itemId)).toMatchObject([{ qty: 30 }]);
    expect(bots).toBeNull();
  });
});
