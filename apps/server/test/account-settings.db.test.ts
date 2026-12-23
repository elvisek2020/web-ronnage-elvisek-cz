/**
 * M4.16 (ADR 0056): the Drizzle AccountSettingsRepository on PostgreSQL against the shared cases, and
 * what only the database does. Needs a disposable PostgreSQL:
 * `DATABASE_URL=postgres://... pnpm --filter @ronnage/server test`.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AccountSettingsRepository } from '../src/account-settings';
import type { AccountRepository } from '../src/auth/types';
import type { CharacterRepository } from '../src/characters/types';
import {
  createAccountRepository,
  createAccountSettingsRepository,
  createCharacterRepository,
  createDatabase,
  type Database,
  schema,
} from '../src/persistence';
import { accountSettingsCases, setting } from './account-settings-cases';
import { testEmail } from './support-http';

const url = process.env.DATABASE_URL;
const migrationsDir = fileURLToPath(new URL('../drizzle', import.meta.url));

describe.skipIf(!url)('account settings on PostgreSQL', () => {
  let database: Database;
  let accounts: AccountRepository;
  let characters: CharacterRepository;
  let repo: AccountSettingsRepository;
  const created: string[] = [];

  beforeAll(async () => {
    database = createDatabase(url ?? '');
    await database.migrate(migrationsDir);
    accounts = createAccountRepository(database.db);
    characters = createCharacterRepository(database.db);
    repo = createAccountSettingsRepository(database.db);
  });
  afterAll(async () => {
    if (created.length > 0) {
      await database.db.delete(schema.account).where(inArray(schema.account.id, created));
    }
    await database.close();
  });

  async function newAccount(): Promise<string> {
    const result = await accounts.create({ email: testEmail('dbsettings'), passwordHash: 'x' });
    if (!result.ok) throw new Error('account not created');
    created.push(result.account.id);
    return result.account.id;
  }
  async function newCharacter(accountId: string): Promise<string> {
    const letters = [...randomBytes(9)].map((byte) => 'abcdefghij'[byte % 10]).join('');
    const result = await characters.create(
      {
        accountId,
        name: `Nast${letters}`,
        nameKey: `nast${letters}`,
        classId: 'class.warden',
        zoneId: 'zone.greenhollow',
        x: 1,
        z: 2,
        hp: 10,
        mp: 5,
      },
      10,
    );
    if (!result.ok) throw new Error(`character not created: ${result.reason}`);
    return result.character.id;
  }

  accountSettingsCases(() => ({
    repo,
    newAccount,
    newCharacter,
    async deleteCharacter(accountId, characterId) {
      const result = await characters.softDelete(accountId, characterId, () => 'ok');
      expect(result.ok).toBe(true);
    },
  }));

  it('an unknown or malformed account stores and lists nothing', async () => {
    for (const id of [randomUUID(), 'not-a-uuid']) {
      expect(await repo.save(id, [setting()])).toEqual([]);
      expect(await repo.list(id)).toEqual([]);
    }
  });

  it('one row per section, also for the account sections (null character)', async () => {
    const account = await newAccount();
    await repo.save(account, [setting()]);
    await repo.save(account, [setting({ changedAt: new Date(), data: { n: 2 } })]);
    const rows = await database.db
      .select()
      .from(schema.accountSetting)
      .where(eq(schema.accountSetting.accountId, account));
    expect(rows).toHaveLength(1);
    await expect(
      database.db.execute(
        sql`insert into account_setting (account_id, section, format, data, changed_at) values (${account}, 'controls', 1, '{}', now())`,
      ),
    ).rejects.toThrow();
  });

  it('the rows go with a really deleted account (cascade)', async () => {
    const account = await newAccount();
    await repo.save(account, [setting()]);
    await database.db.delete(schema.account).where(eq(schema.account.id, account));
    const left = await database.db
      .select()
      .from(schema.accountSetting)
      .where(eq(schema.accountSetting.accountId, account));
    expect(left).toEqual([]);
  });
});
