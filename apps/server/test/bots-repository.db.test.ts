/**
 * M4.19 (ADR 0064): BotRepository on PostgreSQL with the shared cases, and `inventory economy` without bots.
 * Needs a DISPOSABLE PostgreSQL: the cases empty the tables of the bots.
 * `DATABASE_URL=postgres://... pnpm --filter @ronnage/server test`.
 */
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BOT_PASSWORD_HASH, type BotProfile } from '../src/bots/types';
import {
  createBotRepository,
  createCharacterRepository,
  createDatabase,
  createHotbarRepository,
  createInventoryAdminRepository,
  createInventoryRepository,
  type Database,
  schema,
} from '../src/persistence';
import { botInput, describeBotRepository } from './bots-repository-cases';
import { CASE_KIT, CASE_RULES } from './inventory-repository-cases';

const url = process.env.DATABASE_URL;
const migrationsDir = fileURLToPath(new URL('../drizzle', import.meta.url));

/** What `inventory verify` says about a character with nothing wrong. */
const CLEAN = { characters: [{ ok: true, mismatches: [] }] };

describe.skipIf(!url)('BotRepository on PostgreSQL', () => {
  let database: Database;
  const { account, botControl, botLoadRun, botProfile, character, itemLedger } = schema;

  async function empty() {
    const { db } = database;
    const rows = await db.select({ id: botProfile.accountId }).from(botProfile);
    const ids = rows.map((row) => row.id);
    if (ids.length > 0) await db.delete(account).where(inArray(account.id, ids));
    await db.delete(botControl);
    await db.delete(botLoadRun);
  }
  const seed = () => randomBytes(6).toString('hex');

  beforeAll(async () => {
    database = createDatabase(url ?? '');
    await database.migrate(migrationsDir);
  });
  afterAll(async () => {
    await empty();
    await database.close();
  });

  describeBotRepository('cases', async () => {
    await empty();
    return { repo: createBotRepository(database.db), seed: seed() };
  });

  it('creates an account nobody can sign in to, and nothing at all when the name is taken', async () => {
    await empty();
    const { db } = database;
    const repo = createBotRepository(db);
    const input = botInput(7, seed());
    const now = new Date();
    const created = await repo.create(input, now);
    if (!created.ok) throw new Error('not created');
    const { accountId, characterId } = created.profile;
    const [owner] = await db.select().from(account).where(eq(account.id, accountId));
    expect(owner).toMatchObject({
      kind: 'bot',
      role: 'player',
      email: input.email,
      passwordHash: BOT_PASSWORD_HASH,
      emailVerifiedAt: now,
    });
    expect(await createCharacterRepository(db).findOwned(accountId, characterId)).toMatchObject({
      name: input.character.name,
      appearance: input.character.appearance,
      level: 1,
    });
    const taken = { ...input, slot: 8, email: `x${input.email}` };
    expect(await repo.create(taken, now)).toMatchObject({ reason: 'name_taken' });
    expect(await db.select().from(account).where(eq(account.email, taken.email))).toEqual([]);

    await db.update(character).set({ deletedAt: now }).where(eq(character.id, characterId));
    expect(await repo.profiles()).toEqual([]);
  });

  it('renames only the living character of a bot and changes nothing but the name', async () => {
    await empty();
    const { db } = database;
    const repo = createBotRepository(db);
    const run = seed();
    const created = await repo.create(botInput(5, run), new Date());
    if (!created.ok) throw new Error('not created');
    const { profile } = created;
    const row = async (id: string) =>
      (await db.select().from(character).where(eq(character.id, id)))[0];
    const { name, nameKey } = botInput(5, run, 1).character;
    const free = botInput(5, run, 2).character;

    // A living player has the name: the index refuses it, whatever the case of the letters.
    const [owner] = await db
      .insert(account)
      .values({ email: `rename-${run}@example.test`, passwordHash: 'x' })
      .returning({ id: account.id });
    if (!owner) throw new Error('no account');
    try {
      const { appearance, ...look } = botInput(5, run, 1).character;
      const [player] = await db
        .insert(character)
        .values({ ...look, appearance: { ...appearance }, accountId: owner.id })
        .returning();
      if (!player) throw new Error('no character');
      const before = await row(profile.characterId);
      expect(await repo.rename(profile, { name: name.toUpperCase(), nameKey })).toBe('name_taken');
      expect(await row(profile.characterId)).toEqual(before);

      // A player's character is out of reach, even if the slot claimed it.
      const claimed = { ...profile, accountId: owner.id, characterId: player.id, name };
      expect(await repo.rename(claimed, free)).toBe('gone');
      expect(await repo.rename({ ...claimed, accountId: profile.accountId }, free)).toBe('gone');
      expect(await row(player.id)).toEqual(player);

      // The name of a deleted character is free. Level, things, version and the last visit stay.
      await db.update(character).set({ deletedAt: new Date() }).where(eq(character.id, player.id));
      expect(await repo.rename(profile, { name, nameKey })).toBe('renamed');
      expect(await row(profile.characterId)).toEqual({ ...before, name, nameKey });
      expect(await repo.rename(profile, free)).toBe('gone');
    } finally {
      await db.delete(account).where(eq(account.id, owner.id));
    }
  });

  it('starts a bot again: the old character is retired with its history, the new one has nothing', async () => {
    await empty();
    const { db } = database;
    const repo = createBotRepository(db);
    const inventory = createInventoryRepository(db, CASE_RULES);
    const admin = createInventoryAdminRepository(db);
    const input = botInput(2, seed());
    const created = await repo.create(input, new Date());
    if (!created.ok) throw new Error('not created');
    const { profile } = created;
    const { accountId, characterId } = profile;
    await inventory.load(characterId, CASE_KIT);
    await createHotbarRepository(db).save(characterId, [null, null], 5);
    await db
      .update(character)
      .set({ level: 9, xp: 400, sp: 30 })
      .where(eq(character.id, characterId));
    const ledger = () =>
      db
        .select()
        .from(itemLedger)
        .where(eq(itemLedger.characterId, characterId))
        .orderBy(itemLedger.id);
    const written = await ledger();
    expect(written.length).toBeGreaterThan(0);

    const [renewed] =
      (await repo.restart([{ profile, character: input.character }], () => true)) ?? [];
    if (!renewed) throw new Error('not started again');
    expect(renewed).toMatchObject({ slot: 2, accountId, name: input.character.name });
    const rows = await db.select().from(character).where(eq(character.accountId, accountId));
    expect(rows).toHaveLength(2);
    expect(rows.find((row) => row.id === characterId)).toMatchObject({
      level: 9,
      deletedAt: expect.any(Date) as Date,
    });
    expect(rows.find((row) => row.id === renewed.characterId)).toMatchObject({
      ...{ level: 1, xp: 0, sp: 0, currency: 0, starterKitAt: null, deletedAt: null, version: 1 },
      name: input.character.name,
    });
    // Nothing of the history is gone, and both accounts of it agree.
    expect(await ledger()).toEqual(written);
    expect(await admin.verify(characterId)).toMatchObject(CLEAN);
    const kit = await inventory.load(renewed.characterId, CASE_KIT);
    expect(kit?.items).toHaveLength(CASE_KIT.length);
    expect(await admin.verify(renewed.characterId)).toMatchObject(CLEAN);
    // What the old character earned still counts as money of bots. Not `shop_sell`: `empty` deletes the account, the ledger stays, and
    // the case about money below asks for that reason among the players.
    await db.insert(itemLedger).values({
      ...{ characterId, reason: 'loot' as const, sourceRef: 'npc.test' },
      ...{ txId: crypto.randomUUID(), op: 'currency' as const, currencyDelta: 730 },
    });
    expect((await admin.economy(new Date(Date.now() - 60_000))).bots?.in).toBeGreaterThanOrEqual(
      730,
    );
  });

  it('never starts the character of a player again, even when the slot itself claims it', async () => {
    await empty();
    const { db } = database;
    const repo = createBotRepository(db);
    const run = seed();
    const created = await repo.create(botInput(4, run), new Date());
    if (!created.ok) throw new Error('not created');
    const { profile } = created;
    const [owner] = await db
      .insert(account)
      .values({ email: `restart-${run}@example.test`, passwordHash: 'x' })
      .returning({ id: account.id });
    if (!owner) throw new Error('no account');
    try {
      const { appearance, ...look } = botInput(4, run, 1).character;
      const [player] = await db
        .insert(character)
        .values({ ...look, appearance: { ...appearance }, accountId: owner.id, level: 20 })
        .returning();
      if (!player) throw new Error('no character');
      const next = botInput(4, run, 2).character;
      const asked: string[] = [];
      const again = (over: Partial<BotProfile>) =>
        repo.restart(
          [{ profile: { ...profile, ...over }, character: next }],
          (id) => asked.push(id) > 0,
        );
      const theirs = { accountId: owner.id, characterId: player.id };
      expect(await again(theirs)).toEqual([]);
      expect(await again({ characterId: player.id })).toEqual([]);
      // Somebody wrote the player into the table of the bots by hand.
      const slot = eq(botProfile.slot, profile.slot);
      await db.update(botProfile).set(theirs).where(slot);
      expect(await again(theirs)).toEqual([]);
      await db.update(botProfile).set({ accountId: profile.accountId }).where(slot);
      expect(await again({ characterId: player.id })).toEqual([]);
      expect(asked).toEqual([]);
      expect(await db.select().from(character).where(eq(character.accountId, owner.id))).toEqual([
        player,
      ]);
      await db.update(botProfile).set({ characterId: profile.characterId }).where(slot);
    } finally {
      await db.delete(account).where(eq(account.id, owner.id));
    }
  });

  it('two starts at once: one name goes to one bot', async () => {
    await empty();
    const repo = createBotRepository(database.db);
    const run = seed();
    const bots = await Promise.all(
      [1, 2].map((slot) => repo.create(botInput(slot, run), new Date())),
    );
    const to = botInput(3, run).character;
    const outcomes = await Promise.all(
      bots.map(async (bot) => (bot.ok ? repo.rename(bot.profile, to) : 'not created')),
    );
    expect(outcomes.sort()).toEqual(['name_taken', 'renamed']);
  });

  it('economy: money of bots only in its own line', async () => {
    await empty();
    const { db } = database;
    const created = await createBotRepository(db).create(botInput(0, seed()), new Date());
    if (!created.ok) throw new Error('not created');
    const { characterId } = created.profile;
    const since = new Date(Date.now() - 60_000);
    const itemId = `item.bot_${randomBytes(4).toString('hex')}`;
    const row = { characterId, reason: 'shop_sell' as const, sourceRef: 'npc.test' };
    await db.insert(itemLedger).values([
      { ...row, txId: crypto.randomUUID(), op: 'currency' as const, currencyDelta: 730 },
      { ...row, txId: crypto.randomUUID(), op: 'currency' as const, currencyDelta: -30 },
      { ...row, txId: crypto.randomUUID(), op: 'qty' as const, itemId, qtyDelta: -3 },
    ]);
    const economy = await createInventoryAdminRepository(db).economy(since);
    expect(economy.bots).toEqual({ in: 730, out: 30 });
    expect(economy.items.filter((item) => item.itemId === itemId)).toEqual([]);
    const sold = economy.flows.find((flow) => flow.reason === 'shop_sell');
    // Other files trade at the same time, never for this much.
    expect(sold?.in ?? 0).toBeLessThan(730);
  });
});
