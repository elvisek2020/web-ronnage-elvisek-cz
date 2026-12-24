/**
 * M4.19 (ADR 0065): who the query of „Síň slávy“ takes. Needs a disposable PostgreSQL:
 * `DATABASE_URL=postgres://... pnpm --filter @ronnage/server test`.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BOT_PASSWORD_HASH } from '../src/bots/types';
import {
  createCharacterRepository,
  createDatabase,
  createHallOfFameRepository,
  type Database,
  schema,
} from '../src/persistence';
import { testEmail } from './support-http';

const url = process.env.DATABASE_URL;
const migrationsDir = fileURLToPath(new URL('../drizzle', import.meta.url));
const NOW = new Date();
const hour = (sign: number) => new Date(NOW.getTime() + sign * 3_600_000);

describe.skipIf(!url)('hall of fame on PostgreSQL', () => {
  let database: Database;
  const accounts: string[] = [];
  const { account, character, characterDiscovery, characterQuestDone } = schema;

  beforeAll(async () => {
    database = createDatabase(url ?? '');
    await database.migrate(migrationsDir);
  });
  afterAll(async () => {
    if (accounts.length > 0) {
      await database.db.delete(account).where(inArray(account.id, accounts));
    }
    await database.close();
  });

  async function newCharacter(
    state: { level: number; xp?: number; deletedAt?: Date },
    owner: Partial<typeof account.$inferInsert> = {},
  ): Promise<string> {
    const [row] = await database.db
      .insert(account)
      .values({ email: testEmail('fame'), passwordHash: 'x', ...owner })
      .returning();
    if (!row) throw new Error('account not created');
    accounts.push(row.id);
    const letters = [...randomBytes(9)].map((byte) => 'abcdefghij'[byte % 10]).join('');
    const created = await createCharacterRepository(database.db).create(
      {
        accountId: row.id,
        name: `Sin${letters}`,
        nameKey: `sin${letters}`,
        classId: 'class.warden',
        zoneId: 'zone.greenhollow',
        x: 1,
        z: 2,
        hp: 10,
        mp: 5,
      },
      10,
    );
    if (!created.ok) throw new Error('character not created');
    await database.db.update(character).set(state).where(eq(character.id, created.character.id));
    return created.character.id;
  }

  it('living characters of players without a ban, with finished quests and discoveries', async () => {
    // Other test files write to the same database: levels nobody else uses keep these rows first.
    const best = await newCharacter({ level: 903, xp: 5 }, { role: 'admin' });
    const second = await newCharacter({ level: 902, xp: 70 }, { bannedUntil: hour(-1) });
    const third = await newCharacter({ level: 902, xp: 7 });
    await newCharacter({ level: 910 }, { bannedUntil: hour(1) });
    await newCharacter({ level: 911 }, { kind: 'bot', passwordHash: BOT_PASSWORD_HASH });
    await newCharacter({ level: 912, deletedAt: NOW });

    const done = (questId: string, period = '') => ({
      characterId: third,
      questId,
      period,
      xp: 0,
      sp: 0,
      txId: randomUUID(),
    });
    await database.db
      .insert(characterQuestDone)
      .values([done('quest.a'), done('quest.b'), done('contract.c', '2026-12-23')]);
    await database.db.insert(characterDiscovery).values(
      (['a', 'b', 'c'] as const).map((refId) => ({
        characterId: third,
        zoneId: 'zone.greenhollow',
        kind: 'landmark' as const,
        refId,
      })),
    );

    const rows = await createHallOfFameRepository(database.db).characters(3, NOW);
    expect(rows.map((row) => row.characterId)).toEqual([best, second, third]);
    expect(rows[0]).toMatchObject({ level: 903, xp: 5, quests: 0, discoveries: 0 });
    expect(rows[2]).toMatchObject({ level: 902, xp: 7, quests: 2, discoveries: 3 });
  });
});
