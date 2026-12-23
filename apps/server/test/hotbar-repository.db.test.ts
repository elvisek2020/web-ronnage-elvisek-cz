/**
 * M7 action bars on PostgreSQL (docs/milestones/M7.md §8.3, ADR 0032): the Drizzle
 * HotbarRepository (round trip, whole-bar replace, foreign key cascade on character delete) and the
 * table's check constraints from migration 0009 (M4.10: migration 0011 adds the row type `item`,
 * ADR 0036). Needs a disposable PostgreSQL:
 * `DATABASE_URL=postgres://... pnpm --filter @ronnage/server test`.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AccountRepository } from '../src/auth/types';
import type { HotbarRepository, HotbarSlots } from '../src/characters/hotbars';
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

  it('M4.9: writes and reads a 10-slot bar (slots 0–9)', async () => {
    const characterId = await newCharacter();
    const bar: HotbarSlots = [
      { type: 'action', id: 'attack' },
      { type: 'action', id: 'sit' },
      { type: 'skill', id: 'skill.heavy_blow' },
      null,
      null,
      null,
      null,
      null,
      { type: 'skill', id: 'skill.iron_skin' },
      { type: 'action', id: 'attack' },
    ];
    await repo.save(characterId, bar);
    const rows = await repo.load(characterId);
    expect(rows.map((row) => row.slot)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(rows[8]).toEqual({ slot: 8, type: 'skill', ref: 'skill.iron_skin' });
    expect(rows[9]).toEqual({ slot: 9, type: 'action', ref: 'attack' });
    expect(rows[5]).toEqual({ slot: 5, type: 'empty', ref: '' });
    // Replacing with a 5-slot bar leaves no stale rows 5–9.
    await repo.save(characterId, bar.slice(0, 5));
    expect((await repo.load(characterId)).map((row) => row.slot)).toEqual([0, 1, 2, 3, 4]);
  });

  it('M4.10: round-trips item rows (ref = item id) next to actions and skills', async () => {
    const characterId = await newCharacter();
    await repo.save(characterId, [
      { type: 'action', id: 'attack' },
      { type: 'item', id: 'item.small_draught' },
      { type: 'skill', id: 'skill.heavy_blow' },
      null,
      { type: 'item', id: 'item.small_draught' },
    ]);
    expect(await repo.load(characterId)).toEqual([
      { slot: 0, type: 'action', ref: 'attack' },
      { slot: 1, type: 'item', ref: 'item.small_draught' },
      { slot: 2, type: 'skill', ref: 'skill.heavy_blow' },
      { slot: 3, type: 'empty', ref: '' },
      { slot: 4, type: 'item', ref: 'item.small_draught' },
    ]);
    // A direct insert of an `item` row passes the check constraint of migration 0011.
    const other = await newCharacter();
    await database.db
      .insert(schema.characterHotbar)
      .values({ characterId: other, slot: 9, type: 'item', ref: 'item.small_draught' });
    expect(await repo.load(other)).toEqual([{ slot: 9, type: 'item', ref: 'item.small_draught' }]);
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
    // M4.10: `item` is a valid type since migration 0011; an unknown type is still refused.
    await expect(
      database.db
        .insert(schema.characterHotbar)
        .values({ characterId, slot: 0, type: 'potion' as never, ref: 'item.x' }),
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

  it('M4.16: migration 0016 stores the old default bar of characters without rows, once', async () => {
    const file = readFileSync(`${migrationsDir}/0016_m4_16_account_settings.sql`, 'utf8');
    const backfill = file.split('--> statement-breakpoint').at(-1) ?? '';
    expect(backfill).toContain('INSERT INTO "character_hotbar"');
    const untouched = await newCharacter();
    const own = await newCharacter();
    await repo.save(own, [null, { type: 'action', id: 'attack' }]);
    const before = await repo.load(own);
    // Only the two of this test: other suites delete their characters at the same time.
    const mine = `WHERE c."id" IN ('${untouched}', '${own}') AND`;
    expect(backfill).toContain('WHERE c."deleted_at"');
    const statement = backfill.replace('WHERE', mine);
    const rollback = new Error('rollback');
    // Rolled back: other suites share this database and expect characters without rows.
    await expect(
      database.db.transaction(async (tx) => {
        const barOf = (id: string) =>
          tx
            .select()
            .from(schema.characterHotbar)
            .where(eq(schema.characterHotbar.characterId, id))
            .orderBy(schema.characterHotbar.slot);
        for (let run = 0; run < 2; run++) await tx.execute(sql.raw(statement));
        expect((await barOf(untouched)).map(({ type, ref }) => `${type}:${ref}`)).toEqual([
          'action:attack',
          'action:sit',
          'skill:skill.heavy_blow',
          'skill:skill.iron_skin',
          'skill:skill.battle_cry',
          'skill:skill.hamstring',
          'skill:skill.second_wind',
          'empty:',
          'empty:',
          'empty:',
        ]);
        expect(await barOf(own)).toHaveLength(before.length);
        throw rollback;
      }),
    ).rejects.toBe(rollback);
    expect(await repo.load(untouched)).toEqual([]);
  });
});
