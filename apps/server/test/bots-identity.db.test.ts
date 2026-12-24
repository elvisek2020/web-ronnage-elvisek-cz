/**
 * M4.19 (ADR 0064 §1): what PostgreSQL itself refuses for the account of a bot (migration 0017). Needs a
 * disposable PostgreSQL: `DATABASE_URL=postgres://... pnpm --filter @ronnage/server test`.
 */
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BOT_EMAIL_DOMAIN, BOT_PASSWORD_HASH } from '../src/bots/types';
import {
  createAccountRepository,
  createDatabase,
  createModerationRepository,
  type Database,
  schema,
} from '../src/persistence';
import { testEmail } from './support-http';

const url = process.env.DATABASE_URL;
const migrationsDir = fileURLToPath(new URL('../drizzle', import.meta.url));

describe.skipIf(!url)('account of a bot on PostgreSQL', () => {
  let database: Database;
  const { account } = schema;
  beforeAll(async () => {
    database = createDatabase(url ?? '');
    await database.migrate(migrationsDir);
  });
  afterAll(async () => {
    await database.close();
  });

  it('never has a password or a staff role; an ordinary account stays a player', async () => {
    const { db } = database;
    const email = `bot-${randomUUID()}@${BOT_EMAIL_DOMAIN}`;
    await expect(
      db.insert(account).values({ email, passwordHash: '$argon2id$x', kind: 'bot' }),
    ).rejects.toThrow();
    const [bot] = await db
      .insert(account)
      .values({ email, passwordHash: BOT_PASSWORD_HASH, kind: 'bot' })
      .returning();
    const id = bot?.id ?? '';
    const player = await createAccountRepository(db).create({
      email: testEmail('kind'),
      passwordHash: 'x',
    });
    if (!player.ok) throw new Error('not created');
    try {
      for (const change of [{ passwordHash: 'x' }, { role: 'admin' as const }]) {
        await expect(db.update(account).set(change).where(eq(account.id, id))).rejects.toThrow();
      }
      expect(await createAccountRepository(db).findById(id)).toMatchObject({ kind: 'bot' });
      const moderation = createModerationRepository(db);
      expect((await moderation.joinProfile(id, new Date()))?.kind).toBe('bot');
      expect(player.account.kind).toBe('player');
      expect((await moderation.joinProfile(player.account.id, new Date()))?.kind).toBe('player');
    } finally {
      await db.delete(account).where(eq(account.id, id));
      await db.delete(account).where(eq(account.id, player.account.id));
    }
  });
});
