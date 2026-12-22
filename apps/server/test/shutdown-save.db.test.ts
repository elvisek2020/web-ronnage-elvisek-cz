/**
 * P1.2 acceptance 5 (docs/milestones/P1.2.md §13.1, ADR 0026 §6): a SIGTERM-style
 * `gracefullyShutdown(false)` writes every character's position, HP and level to PostgreSQL
 * before it resolves (index.ts closes the pool right after), even with slow saves. Needs a
 * disposable PostgreSQL: `DATABASE_URL=postgres://... pnpm --filter @ronnage/server test`.
 */
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  type LevelUpMessage,
  type SelfMessage,
  type ServerNoticeMessage,
  type VitalsMessage,
} from '@ronnage/protocol';
import { characterNameKey } from '@ronnage/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createAccountRepository,
  createCharacterRepository,
  createDatabase,
} from '../src/persistence';
import { account } from '../src/persistence/schema';
import { TEST_ZONE, testDeps } from './fixtures';
import { LEVEL_UP_MOB, levelUpHttpContent, withDelayedSaves } from './support-http';
import {
  eventually,
  joinAs,
  mobsOf,
  playerOf,
  type RoomHarness,
  startRoomServer,
} from './support-room';

const url = process.env.DATABASE_URL;
const migrations = fileURLToPath(new URL('../drizzle', import.meta.url));
const TARGET = { x: 42, z: 46 };
/** A class of `levelUpHttpContent` (the HTTP test classes, not TEST_CLASS). */
const CLASS = { id: 'class.warden', hp: 120, mp: 40 };

describe.skipIf(!url)('graceful shutdown with PostgreSQL', () => {
  const database = createDatabase(url ?? '');
  const accounts = createAccountRepository(database.db);
  const characters = createCharacterRepository(database.db);
  const slow = withDelayedSaves(characters, 300);
  const accountIds: string[] = [];
  let harness: RoomHarness;

  beforeAll(async () => {
    await database.migrate(migrations);
    harness = await startRoomServer(({ tokens }) =>
      testDeps({
        tokens,
        characters: slow.repository,
        content: levelUpHttpContent(0.5),
        maintenanceDrainTimeoutS: 10,
      }),
    );
  });
  afterAll(async () => {
    await harness?.colyseus.shutdown();
    for (const id of accountIds) await database.db.delete(account).where(eq(account.id, id));
    await database.close();
  });

  it('writes position, HP and level before gracefullyShutdown resolves', async () => {
    const suffix = randomBytes(4).toString('hex');
    const created = await accounts.create({
      email: `shutdown-db-${suffix}@ronnage.test`,
      passwordHash: 'not-a-real-hash',
    });
    if (!created.ok) throw new Error(`account: ${created.reason}`);
    accountIds.push(created.account.id);
    const name = `Restart${suffix.replace(/\d/g, 'q')}`;
    const made = await characters.create(
      {
        accountId: created.account.id,
        name,
        nameKey: characterNameKey(name),
        classId: CLASS.id,
        zoneId: TEST_ZONE.id,
        x: TEST_ZONE.spawn_point.x,
        z: TEST_ZONE.spawn_point.z,
        hp: CLASS.hp,
        mp: CLASS.mp,
      },
      1,
    );
    if (!made.ok) throw new Error(`character: ${made.reason}`);

    const player = await joinAs(harness, made.character);
    const { entityId } = await player.log.next<SelfMessage>('self');
    let mobId = 0;
    await eventually(() => {
      const mob = mobsOf(player.room).find((m) => m.templateId === LEVEL_UP_MOB.id && !m.dead);
      expect(mob).toBeDefined();
      mobId = mob!.id;
    });
    player.room.send('attack', { entityId: mobId, seq: 1 });
    await expect(player.log.next<LevelUpMessage>('level_up', 1, 10_000)).resolves.toEqual({
      level: 2,
    });
    player.room.send('move_to', { ...TARGET, seq: 2 });
    await eventually(() => {
      const me = playerOf(player.room, entityId);
      expect(me?.x).toBeCloseTo(TARGET.x, 1);
      expect(me?.z).toBeCloseTo(TARGET.z, 1);
    }, 6000);

    const savesBefore = slow.savesDone();
    await harness.colyseus.server.gracefullyShutdown(false);
    // No waiting after this point: the row must already be there.
    expect(slow.savesDone()).toBeGreaterThan(savesBefore);
    const row = await characters.findOwned(created.account.id, made.character.id);
    const vitals = player.log.all<VitalsMessage>('vitals').at(-1)!;
    expect(row).toMatchObject({ level: 2, hp: Math.round(vitals.hp) });
    expect(row!.x).toBeCloseTo(TARGET.x, 1);
    expect(row!.z).toBeCloseTo(TARGET.z, 1);
    expect(row!.version).toBeGreaterThan(made.character.version);
    expect(player.log.all<ServerNoticeMessage>('server_notice').at(-1)).toMatchObject({
      kind: 'restarting',
    });
  }, 30_000);
});
