/**
 * M4.19 (ADR 0064): BotRepository on PostgreSQL with the shared cases, and `inventory economy` without bots.
 * Needs a DISPOSABLE PostgreSQL: the cases empty the tables of the bots.
 * `DATABASE_URL=postgres://... pnpm --filter @ronnage/server test`.
 */
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BOT_PASSWORD_HASH } from '../src/bots/types';
import {
  createBotRepository,
  createCharacterRepository,
  createDatabase,
  createInventoryAdminRepository,
  type Database,
  schema,
} from '../src/persistence';
import { botInput, describeBotRepository } from './bots-repository-cases';

const url = process.env.DATABASE_URL;
const migrationsDir = fileURLToPath(new URL('../drizzle', import.meta.url));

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
