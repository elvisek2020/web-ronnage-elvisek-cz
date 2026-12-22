import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { createDatabase } from '../src/persistence';
import { account, character, session } from '../src/persistence/schema';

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

  it('M4.3: character.appearance is jsonb NOT NULL DEFAULT {} (migration 0003)', async () => {
    await database.migrate(migrations);
    const { db } = database;
    const columns = await db.execute<{
      data_type: string;
      is_nullable: string;
      column_default: string | null;
    }>(sql`SELECT data_type, is_nullable, column_default FROM information_schema.columns
           WHERE table_schema = current_schema() AND table_name = 'character' AND column_name = 'appearance'`);
    expect(columns.rows).toEqual([
      { data_type: 'jsonb', is_nullable: 'NO', column_default: "'{}'::jsonb" },
    ]);

    await db
      .transaction(async (tx) => {
        const [owner] = await tx
          .insert(account)
          .values({ email: `look-${Date.now()}@example.test`, passwordHash: 'x' })
          .returning();
        const base = {
          accountId: owner!.id,
          classId: 'class.warden',
          zoneId: 'zone.test_meadow',
          x: 1,
          z: 2,
          hp: 10,
          mp: 5,
        };
        // A row written like before M4.3 (no appearance column in the insert) gets `{}`.
        await tx.execute(sql`INSERT INTO "character" (account_id, name, name_key, class_id,
          zone_id, x, z, hp, mp) VALUES (${owner!.id}, 'Stary', ${`stary-${Date.now()}`},
          'class.warden', 'zone.test_meadow', 1, 2, 10, 5)`);
        const look = { body: 'sturdy', skin: 'fair', hair: 'short' };
        await tx
          .insert(character)
          .values({ ...base, name: 'Novy', nameKey: `novy-${Date.now()}`, appearance: look });
        const rows = await tx
          .select({ name: character.name, appearance: character.appearance })
          .from(character)
          .where(sql`${character.accountId} = ${owner!.id}`)
          .orderBy(character.name);
        expect(rows).toEqual([
          { name: 'Novy', appearance: look },
          { name: 'Stary', appearance: {} },
        ]);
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
