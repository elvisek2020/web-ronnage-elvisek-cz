import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { createDatabase } from '../src/persistence';
import { account, session } from '../src/persistence/schema';

// Needs a disposable PostgreSQL: `DATABASE_URL=postgres://... pnpm --filter @ronnage/server test`.
const url = process.env.DATABASE_URL;
const migrations = fileURLToPath(new URL('../drizzle', import.meta.url));

describe.skipIf(!url)('persistence (PostgreSQL)', () => {
  const database = createDatabase(url ?? '');
  afterAll(() => database.close());

  it('applies migrations idempotently and stores an account with a session', async () => {
    await database.migrate(migrations);
    await database.migrate(migrations);
    expect(await database.ping()).toBe(true);

    const { db } = database;
    await db
      .transaction(async (tx) => {
        const [created] = await tx
          .insert(account)
          .values({ email: `Test-${Date.now()}@example.test`, passwordHash: 'x' })
          .returning();
        expect(created?.version).toBe(1);
        await tx.insert(session).values({
          tokenHash: `hash-${created?.id}`,
          accountId: created!.id,
          familyId: crypto.randomUUID(),
          expiresAt: new Date(Date.now() + 60_000),
        });
        const rows = await tx
          .select()
          .from(session)
          .where(sql`${session.accountId} = ${created!.id}`);
        expect(rows).toHaveLength(1);
        tx.rollback();
      })
      .catch((error: unknown) => {
        if (!(error instanceof Error && error.message.includes('Rollback'))) throw error;
      });
  });

  it('reports a down database without throwing', async () => {
    const down = createDatabase('postgres://nobody:nothing@127.0.0.1:1/none');
    expect(await down.ping()).toBe(false);
    await down.close();
  });
});
