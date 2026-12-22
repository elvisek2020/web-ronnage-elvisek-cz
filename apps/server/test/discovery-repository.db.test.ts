/**
 * M6.2 discoveries on PostgreSQL (docs/milestones/M6.2.md §6.6, ADR 0040): the Drizzle
 * DiscoveryRepository against the shared cases, the foreign key cascade on character delete and
 * the table's check constraints from migration 0012_m6_2_discovery. Needs a disposable
 * PostgreSQL: `DATABASE_URL=postgres://... pnpm --filter @ronnage/server test`.
 */
import { fileURLToPath } from 'node:url';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AccountRepository } from '../src/auth/types';
import type { DiscoveryRepository } from '../src/characters/discoveries';
import type { CharacterRepository } from '../src/characters/types';
import {
  createAccountRepository,
  createCharacterRepository,
  createDatabase,
  createDiscoveryRepository,
  type Database,
  schema,
} from '../src/persistence';
import { discoveryRepositoryCases } from './discovery-repository-cases';
import { testEmail } from './support-http';

const url = process.env.DATABASE_URL;
const migrationsDir = fileURLToPath(new URL('../drizzle', import.meta.url));

describe.skipIf(!url)('character discoveries on PostgreSQL', () => {
  let database: Database;
  let accounts: AccountRepository;
  let characters: CharacterRepository;
  let repo: DiscoveryRepository;

  beforeAll(async () => {
    database = createDatabase(url ?? '');
    await database.migrate(migrationsDir);
    accounts = createAccountRepository(database.db);
    characters = createCharacterRepository(database.db);
    repo = createDiscoveryRepository(database.db);
  });
  afterAll(async () => {
    await database.close();
  });

  let counter = 0;
  async function newCharacter(): Promise<string> {
    const created = await accounts.create({ email: testEmail('dbdiscovery'), passwordHash: 'x' });
    if (!created.ok) throw new Error('account not created');
    counter += 1;
    const suffix = `${Date.now().toString(36).replace(/[0-9]/g, '')}${'abcdefghij'[counter % 10]}`;
    const character = await characters.create(
      {
        accountId: created.account.id,
        name: `Objev${suffix}`,
        nameKey: `objev${suffix}`,
        classId: 'class.warden',
        zoneId: 'zone.greenhollow',
        x: 1,
        z: 2,
        hp: 10,
        mp: 5,
      },
      10,
    );
    if (!character.ok) throw new Error(`character not created: ${character.reason}`);
    return character.character.id;
  }

  discoveryRepositoryCases(() => ({ repo, newCharacter }));

  it('a malformed character id loads nothing', async () => {
    expect(await repo.load('not-a-uuid', 'zone.greenhollow')).toEqual([]);
  });

  it('rows go with the character (cascade)', async () => {
    const id = await newCharacter();
    await repo.add(id, 'zone.greenhollow', [{ kind: 'waystone', refId: 'blata' }]);
    await database.db.delete(schema.character).where(eq(schema.character.id, id));
    const left = await database.db
      .select()
      .from(schema.characterDiscovery)
      .where(eq(schema.characterDiscovery.characterId, id));
    expect(left).toEqual([]);
  });

  it('the check constraints refuse unknown kinds and empty or long ids', async () => {
    const id = await newCharacter();
    const insert = (kind: string, refId: string) =>
      database.db.execute(
        sql`insert into character_discovery (character_id, zone_id, kind, ref_id) values (${id}, 'zone.greenhollow', ${kind}, ${refId})`,
      );
    await expect(insert('npc', 'x')).rejects.toThrow();
    await expect(insert('waystone', '')).rejects.toThrow();
    await expect(insert('waystone', 'x'.repeat(33))).rejects.toThrow();
    await expect(insert('waystone', 'x'.repeat(32))).resolves.toBeDefined();
  });
});
