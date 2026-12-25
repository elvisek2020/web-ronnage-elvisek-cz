/**
 * M7 action bars on PostgreSQL (docs/milestones/M7.md §8.3, ADR 0032): the Drizzle HotbarRepository against the shared
 * cases, the foreign key cascade on character delete and the table's check constraints (migrations 0009, 0011, 0019). Needs a disposable PostgreSQL:
 * `DATABASE_URL=postgres://... pnpm --filter @ronnage/server test`.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { eq, sql } from 'drizzle-orm';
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
import { hotbarRepositoryCases } from './hotbar-repository-cases';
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

  hotbarRepositoryCases(() => ({ repo, newCharacter }));

  it('M4.10: the table takes a row of type `item` by itself', async () => {
    const id = await newCharacter();
    await database.db
      .insert(schema.characterHotbar)
      .values({ characterId: id, slot: 9, type: 'item', ref: 'item.small_draught' });
    expect((await repo.load(id)).rows).toEqual([
      { slot: 9, type: 'item', ref: 'item.small_draught' },
    ]);
  });

  it('R2.1: never touches the `version` of the character, which belongs to its position', async () => {
    const id = await newCharacter();
    const versionOf = async () =>
      (
        await database.db
          .select({ version: schema.character.version })
          .from(schema.character)
          .where(eq(schema.character.id, id))
      )[0]?.version;
    const before = await versionOf();
    await repo.save(id, [null], 6);
    expect(await versionOf()).toBe(before);
  });

  it('R2.1: what the server before 0019 does with a longer bar: it writes ten rows, the number stays', async () => {
    const id = await newCharacter();
    await repo.save(
      id,
      Array.from({ length: 20 }, () => ({ type: 'action', id: 'sit' }) as const),
      8,
    );
    // The statements of that release: delete everything, insert the places it knows.
    await database.db.transaction(async (tx) => {
      await tx.execute(sql`delete from character_hotbar where character_id = ${id}`);
      await tx.execute(
        sql`insert into character_hotbar (character_id, slot, type, ref) select ${id}::uuid, n, 'empty', '' from generate_series(0, 9) n`,
      );
    });
    const { rows, offered } = await repo.load(id);
    expect(rows).toHaveLength(10);
    expect(offered).toBe(8);
  });

  it('answers no rows for an id that is not a uuid', async () => {
    expect(await repo.load('not-a-uuid')).toEqual({ rows: [], offered: 5 });
  });

  it('refuses to save a bar for an unknown character (foreign key)', async () => {
    await expect(
      repo.save('00000000-0000-4000-8000-000000000000', [{ type: 'action', id: 'attack' }], 5),
    ).rejects.toThrow();
  });

  it('deletes the bar with its character (ON DELETE CASCADE)', async () => {
    const characterId = await newCharacter();
    await repo.save(characterId, [{ type: 'action', id: 'attack' }, null], 5);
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
      database.db.insert(schema.characterHotbar).values({ characterId, slot: 20, type: 'empty' }),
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
    await repo.save(own, [null, { type: 'action', id: 'attack' }], 5);
    const before = (await repo.load(own)).rows;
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
    expect((await repo.load(untouched)).rows).toEqual([]);
  });
});
