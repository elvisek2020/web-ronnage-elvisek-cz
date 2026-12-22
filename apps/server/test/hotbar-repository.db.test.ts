/**
 * M7 action bars on PostgreSQL (docs/milestones/M7.md §8.3, ADR 0032): the Drizzle
 * HotbarRepository (round trip, whole-bar replace, foreign key cascade on character delete) and the
 * table's check constraints from migration 0009. Needs a disposable PostgreSQL:
 * `DATABASE_URL=postgres://... pnpm --filter @ronnage/server test`.
 */
import { fileURLToPath } from 'node:url';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AccountRepository } from '../src/auth/types';
import type { HotbarRepository } from '../src/characters/hotbars';
import type { CharacterRepository } from '../src/characters/types';
import {
  createAccountRepository,
  createCharacterRepository,
  createDatabase,
  createHotbarRepository,
  type Database,
  schema,
} from '../src/persistence';
import { testEmail } from './support-http';

const url = process.env.DATABASE_URL;
const migrationsDir = fileURLToPath(new URL('../drizzle', import.meta.url));

describe.skipIf(!url)('character hotbars on PostgreSQL', () => {
  let database: Database;
  let accounts: AccountRepository;
  let characters: CharacterRepository;
  let repo: HotbarRepository;

  beforeAll(async () => {
    database = createDatabase(url ?? '');
    await database.migrate(migrationsDir);
    accounts = createAccountRepository(database.db);
    characters = createCharacterRepository(database.db);
    repo = createHotbarRepository(database.db);
  });
  afterAll(async () => {
    await database.close();
  });

  async function newCharacter(): Promise<string> {
    const created = await accounts.create({ email: testEmail('dbhotbar'), passwordHash: 'x' });
    if (!created.ok) throw new Error('account not created');
    const suffix = Math.random().toString(36).slice(2, 8);
    const character = await characters.create(
      {
        accountId: created.account.id,
        name: `Lista${suffix}`,
        nameKey: `lista${suffix}`,
        classId: 'class.warden',
        zoneId: 'zone.test',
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

  it('stores nothing for a new character and round-trips a whole bar', async () => {
    const characterId = await newCharacter();
    expect(await repo.load(characterId)).toEqual([]);
    await repo.save(characterId, [
      { type: 'action', id: 'attack' },
      null,
      { type: 'skill', id: 'skill.heavy_blow' },
    ]);
    expect(await repo.load(characterId)).toEqual([
      { slot: 0, type: 'action', ref: 'attack' },
      { slot: 1, type: 'empty', ref: '' },
      { slot: 2, type: 'skill', ref: 'skill.heavy_blow' },
    ]);
  });

  it('replaces the whole bar (fewer slots leave no stale rows)', async () => {
    const characterId = await newCharacter();
    await repo.save(characterId, [
      { type: 'action', id: 'attack' },
      { type: 'action', id: 'sit' },
      null,
      null,
      { type: 'skill', id: 'skill.iron_skin' },
    ]);
    await repo.save(characterId, [{ type: 'action', id: 'sit' }, null]);
    expect(await repo.load(characterId)).toEqual([
      { slot: 0, type: 'action', ref: 'sit' },
      { slot: 1, type: 'empty', ref: '' },
    ]);
    // Other characters are untouched.
    const other = await newCharacter();
    await repo.save(other, [{ type: 'action', id: 'attack' }]);
    expect(await repo.load(characterId)).toHaveLength(2);
    expect(await repo.load(other)).toEqual([{ slot: 0, type: 'action', ref: 'attack' }]);
  });

  it('answers no rows for an id that is not a uuid', async () => {
    expect(await repo.load('not-a-uuid')).toEqual([]);
  });

  it('refuses to save a bar for an unknown character (foreign key)', async () => {
    await expect(
      repo.save('00000000-0000-4000-8000-000000000000', [{ type: 'action', id: 'attack' }]),
    ).rejects.toThrow();
  });

  it('deletes the bar with its character (ON DELETE CASCADE)', async () => {
    const characterId = await newCharacter();
    await repo.save(characterId, [{ type: 'action', id: 'attack' }, null]);
    await database.db.delete(schema.character).where(eq(schema.character.id, characterId));
    const rows = await database.db
      .select()
      .from(schema.characterHotbar)
      .where(eq(schema.characterHotbar.characterId, characterId));
    expect(rows).toEqual([]);
  });

  it('enforces the slot range and the row types (check constraints)', async () => {
    const characterId = await newCharacter();
    await expect(
      database.db.insert(schema.characterHotbar).values({ characterId, slot: 12, type: 'empty' }),
    ).rejects.toThrow();
    await expect(
      database.db.insert(schema.characterHotbar).values({ characterId, slot: -1, type: 'empty' }),
    ).rejects.toThrow();
    await expect(
      database.db
        .insert(schema.characterHotbar)
        .values({ characterId, slot: 0, type: 'item' as never, ref: 'item.x' }),
    ).rejects.toThrow();
    // A refused save keeps the previous bar.
    await repo.save(characterId, [{ type: 'action', id: 'attack' }]);
    await expect(
      repo.save(
        characterId,
        Array.from({ length: 13 }, () => null),
      ),
    ).rejects.toThrow();
    expect(await repo.load(characterId)).toEqual([{ slot: 0, type: 'action', ref: 'attack' }]);
    // Primary key (character, slot): a duplicate slot is refused.
    await expect(
      database.db.insert(schema.characterHotbar).values([
        { characterId, slot: 3, type: 'empty' },
        { characterId, slot: 3, type: 'empty' },
      ]),
    ).rejects.toThrow();
  });
});
