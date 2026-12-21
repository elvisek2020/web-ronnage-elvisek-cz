import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { type PathMessage, type ProgressMessage, type SelfMessage } from '@ronnage/protocol';
import { characterNameKey } from '@ronnage/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createAccountRepository,
  createCharacterRepository,
  createDatabase,
  createSessionRepository,
} from '../src/persistence';
import { account } from '../src/persistence/schema';
import { TEST_CLASS, TEST_ZONE, testContent, testDeps } from './fixtures';
import { createApiHarness, levelUpHttpContent, withDelayedSaves } from './support-http';
import {
  type CombinedServer,
  createPlayer,
  joinAndLevelUp,
  listedLevel,
  startCombinedServer,
} from './support-leave';
import {
  eventually,
  joinAs,
  near,
  playerOf,
  playersOf,
  type RoomHarness,
  startRoomServer,
} from './support-room';

// Needs a disposable PostgreSQL: `DATABASE_URL=postgres://... pnpm --filter @ronnage/server test`.
const url = process.env.DATABASE_URL;
const migrations = fileURLToPath(new URL('../drizzle', import.meta.url));

/** TEST_ZONE enlarged so the saved position (123.5, 77.25) lies inside it. */
const BIG_ZONE = { ...TEST_ZONE, size: { width: 200, depth: 200 } };
const SAVED = { x: 123.5, z: 77.25 };

describe.skipIf(!url)('ZoneRoom with PostgreSQL', () => {
  const database = createDatabase(url ?? '');
  const accounts = createAccountRepository(database.db);
  const characters = createCharacterRepository(database.db);
  const accountIds: string[] = [];
  let harness: RoomHarness;

  beforeAll(async () => {
    await database.migrate(migrations);
    harness = await startRoomServer(({ tokens }) =>
      testDeps({
        tokens,
        characters,
        content: { ...testContent(), zones: { [BIG_ZONE.id]: BIG_ZONE } },
      }),
    );
  });
  afterAll(async () => {
    await harness?.colyseus.cleanup();
    await harness?.colyseus.shutdown();
    for (const id of accountIds) await database.db.delete(account).where(eq(account.id, id));
    await database.close();
  });

  it('saves the position on leave and restores it on rejoin', async () => {
    const suffix = randomBytes(4).toString('hex');
    const created = await accounts.create({
      email: `room-db-${suffix}@ronnage.test`,
      passwordHash: 'not-a-real-hash',
    });
    if (!created.ok) throw new Error(`account: ${created.reason}`);
    accountIds.push(created.account.id);

    const name = `Zkouska${suffix.replace(/\d/g, 'x')}`;
    const made = await characters.create(
      {
        accountId: created.account.id,
        name,
        nameKey: characterNameKey(name),
        classId: TEST_CLASS.id,
        zoneId: BIG_ZONE.id,
        x: BIG_ZONE.spawn_point.x,
        z: BIG_ZONE.spawn_point.z,
        hp: TEST_CLASS.base_hp,
        mp: TEST_CLASS.base_mp,
      },
      1,
    );
    if (!made.ok) throw new Error(`character: ${made.reason}`);
    // Move the character to the test position through the same API the room uses.
    const moved = await characters.saveState({
      characterId: made.character.id,
      expectedVersion: made.character.version,
      zoneId: BIG_ZONE.id,
      ...SAVED,
      heading: 0.75,
      hp: TEST_CLASS.base_hp,
      mp: TEST_CLASS.base_mp,
      leftWorld: false,
    });
    if (!moved.ok) throw new Error(`move: ${moved.reason}`);
    const before = await characters.findOwned(created.account.id, made.character.id);
    expect(before).toMatchObject({ ...SAVED, version: moved.version });

    const first = await joinAs(harness, before!);
    await first.log.next<SelfMessage>('self');
    await eventually(() =>
      expect(playersOf(first.room)).toMatchObject([
        { x: near(SAVED.x), z: near(SAVED.z), heading: near(0.75) },
      ]),
    );
    await first.room.leave();

    await eventually(async () => {
      const row = await characters.findOwned(created.account.id, made.character.id);
      expect(row).toMatchObject({ ...SAVED, heading: 0.75, version: moved.version + 1 });
    });

    const after = await characters.findOwned(created.account.id, made.character.id);
    const second = await joinAs(harness, after!);
    await second.log.next('self');
    await eventually(() =>
      expect(playersOf(second.room)).toMatchObject([{ name, x: near(SAVED.x), z: near(SAVED.z) }]),
    );
    await second.room.leave();
  });

  it('saves the walked position when a character leaves after walking (M2.md §6.5)', async () => {
    const suffix = randomBytes(4).toString('hex');
    const created = await accounts.create({
      email: `room-db-walk-${suffix}@ronnage.test`,
      passwordHash: 'not-a-real-hash',
    });
    if (!created.ok) throw new Error(`account: ${created.reason}`);
    accountIds.push(created.account.id);

    const name = `Chodec${suffix.replace(/\d/g, 'y')}`;
    const made = await characters.create(
      {
        accountId: created.account.id,
        name,
        nameKey: characterNameKey(name),
        classId: TEST_CLASS.id,
        zoneId: BIG_ZONE.id,
        x: BIG_ZONE.spawn_point.x,
        z: BIG_ZONE.spawn_point.z,
        hp: TEST_CLASS.base_hp,
        mp: TEST_CLASS.base_mp,
      },
      1,
    );
    if (!made.ok) throw new Error(`character: ${made.reason}`);
    const start = { x: BIG_ZONE.spawn_point.x, z: BIG_ZONE.spawn_point.z };
    const target = { x: start.x + 8, z: start.z - 6 };

    const player = await joinAs(harness, made.character);
    const self = await player.log.next<SelfMessage>('self');
    await eventually(() => expect(playerOf(player.room, self.entityId)).toBeDefined());
    player.room.send('move_to', { ...target, seq: 1 });
    const path = await player.log.next<PathMessage>('path');
    expect(path.points.slice(-2)).toEqual([target.x, target.z]);
    await eventually(() => {
      expect(playerOf(player.room, self.entityId)).toMatchObject({
        x: near(target.x),
        z: near(target.z),
        moving: false,
      });
    }, 5000);
    await player.room.leave();

    // The row holds the sim position of the despawn tick (exact, not the quantised state value).
    await eventually(async () => {
      const row = await characters.findOwned(created.account.id, made.character.id);
      expect(row).toMatchObject({ ...target, version: made.character.version + 1 });
    });
  }, 15_000);

  it('restores and saves level, XP and SP across a rejoin (M4.md §6)', async () => {
    const suffix = randomBytes(4).toString('hex');
    const created = await accounts.create({
      email: `room-db-progress-${suffix}@ronnage.test`,
      passwordHash: 'not-a-real-hash',
    });
    if (!created.ok) throw new Error(`account: ${created.reason}`);
    accountIds.push(created.account.id);

    const name = `Postup${suffix.replace(/\d/g, 'z')}`;
    const made = await characters.create(
      {
        accountId: created.account.id,
        name,
        nameKey: characterNameKey(name),
        classId: TEST_CLASS.id,
        zoneId: BIG_ZONE.id,
        x: BIG_ZONE.spawn_point.x,
        z: BIG_ZONE.spawn_point.z,
        hp: TEST_CLASS.base_hp,
        mp: TEST_CLASS.base_mp,
      },
      1,
    );
    if (!made.ok) throw new Error(`character: ${made.reason}`);
    const progress = { level: 3, xp: 250, sp: 7 };
    const saved = await characters.saveState({
      characterId: made.character.id,
      expectedVersion: made.character.version,
      zoneId: BIG_ZONE.id,
      x: BIG_ZONE.spawn_point.x,
      z: BIG_ZONE.spawn_point.z,
      heading: 0,
      hp: TEST_CLASS.base_hp,
      mp: TEST_CLASS.base_mp,
      ...progress,
      leftWorld: false,
    });
    if (!saved.ok) throw new Error(`save: ${saved.reason}`);
    const before = await characters.findOwned(created.account.id, made.character.id);
    expect(before).toMatchObject(progress);

    // Test table: level 3 needs 900 XP to the next level.
    const first = await joinAs(harness, before!);
    const self = await first.log.next<SelfMessage>('self');
    expect(await first.log.next<ProgressMessage>('progress')).toEqual({
      ...progress,
      xpToNext: 900,
    });
    await eventually(() => expect(playerOf(first.room, self.entityId)).toMatchObject({ level: 3 }));
    await first.room.leave();

    await eventually(async () => {
      const row = await characters.findOwned(created.account.id, made.character.id);
      expect(row).toMatchObject({ ...progress, version: saved.version + 1 });
    });

    const after = await characters.findOwned(created.account.id, made.character.id);
    const second = await joinAs(harness, after!);
    await second.log.next('self');
    expect(await second.log.next<ProgressMessage>('progress')).toEqual({
      ...progress,
      xpToNext: 900,
    });
    await second.room.leave();
  });
});

/**
 * Finding 7 (M4.2 §7.2) on PostgreSQL: the zone room and the HTTP API share the save barrier, so
 * `GET /api/characters` right after leaving lists the level the leave save writes. Saves are
 * delayed by SAVE_DELAY_MS on top of the real query, so the race is certain.
 */
describe.skipIf(!url)('Character list right after leaving, with PostgreSQL (M4.2)', () => {
  const SAVE_DELAY_MS = 300;
  const database = createDatabase(url ?? '');
  const accountIds: string[] = [];
  let server: CombinedServer;
  let savesDone: () => number;

  beforeAll(async () => {
    await database.migrate(migrations);
    const harness = createApiHarness();
    const content = levelUpHttpContent();
    const accounts = createAccountRepository(database.db);
    const slow = withDelayedSaves(createCharacterRepository(database.db), SAVE_DELAY_MS);
    savesDone = slow.savesDone;
    server = await startCombinedServer(
      testDeps({
        api: {
          ...harness.deps,
          content,
          accounts,
          sessions: createSessionRepository(database.db),
          characters: slow.repository,
          // Real wall clock: the rows get database timestamps (tokens keep the harness clock).
          now: Date.now,
        },
        zoneId: TEST_ZONE.id,
        content,
        tokens: harness.deps.tokens,
        characters: slow.repository,
        metrics: harness.metrics,
      }),
    );
  });
  afterAll(async () => {
    await server?.colyseus.shutdown();
    for (const id of accountIds) await database.db.delete(account).where(eq(account.id, id));
    await database.close();
  });

  it('lists the new level at once after the leave', async () => {
    const letters = [...randomBytes(6)].map((b) => String.fromCharCode(97 + (b % 26))).join('');
    const player = await createPlayer(server, `Lov${letters}`);
    accountIds.push(player.accountId);
    expect(await listedLevel(server, player)).toBe(1);

    const room = await joinAndLevelUp(server, player);
    const before = savesDone();
    await room.leave();
    expect(savesDone()).toBe(before);
    expect(await listedLevel(server, player)).toBe(2);
    expect(savesDone()).toBe(before + 1);
  }, 20_000);
});
