/**
 * M4.12 admin tools through the zone room on PostgreSQL (docs/milestones/M4.12.md §6.5, ADR 0045):
 * the Drizzle moderation and bug report repositories behind the room. A gm bans an offline player
 * from the game: one transaction (sanction `gm:<name>`, `banned_until`, every refresh session
 * revoked → refresh answers `session_expired`, audit row), the CLI-visible history, the lookup
 * (`gm_player` without an e-mail) and the inbox with the reporting character's name. Needs a
 * disposable PostgreSQL: `DATABASE_URL=postgres://... pnpm --filter @ronnage/server test`.
 */
import { fileURLToPath } from 'node:url';
import {
  type GmBugReportMessage,
  type GmBugReportsMessage,
  type GmCommandPayload,
  type GmPlayerMessage,
  type GmResultMessage,
  type SelfMessage,
} from '@ronnage/protocol';
import { characterNameKey } from '@ronnage/shared';
import { eq } from 'drizzle-orm';
import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAuthService } from '../src/auth/service';
import { createAccessTokenService } from '../src/auth/tokens';
import type { CharacterRecord } from '../src/characters/types';
import {
  createAccountRepository,
  createBugReportRepository,
  createCharacterRepository,
  createDatabase,
  createModerationRepository,
  createSessionRepository,
} from '../src/persistence';
import { account } from '../src/persistence/schema';
import { reportInput } from './bug-report-cases';
import { OPEN_ZONE, TEST_CLASS, testDeps, zoneContent } from './fixtures';
import { fakePasswordHasher, TEST_JWT_SECRET, testEmail, testPassword } from './support-http';
import { eventually, joinAs, playerOf, type RoomHarness, startRoomServer } from './support-room';

const url = process.env.DATABASE_URL;
const migrations = fileURLToPath(new URL('../drizzle', import.meta.url));
const ZONE = OPEN_ZONE.id;
const PACE_MS = 550;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe.skipIf(!url)('M4.12 admin tools through the room on PostgreSQL', () => {
  const database = createDatabase(url ?? '');
  const accounts = createAccountRepository(database.db);
  const characters = createCharacterRepository(database.db);
  const sessions = createSessionRepository(database.db);
  const moderation = createModerationRepository(database.db);
  const bugReports = createBugReportRepository(database.db);
  const accountIds: string[] = [];
  let harness: RoomHarness;

  beforeAll(async () => {
    await database.migrate(migrations);
    harness = await startRoomServer(({ tokens }) =>
      testDeps({
        tokens,
        characters,
        zoneId: ZONE,
        content: zoneContent(OPEN_ZONE),
        moderation,
        bugReports,
      }),
    );
  });
  afterAll(async () => {
    await harness?.colyseus.cleanup();
    await harness?.colyseus.shutdown();
    for (const id of accountIds) await database.db.delete(account).where(eq(account.id, id));
    await database.close();
  });

  const letters = () =>
    Math.random()
      .toString(36)
      .slice(2, 10)
      .replace(/[^a-z]/g, 'x');

  async function newAccount(email: string, passwordHash: string): Promise<string> {
    const created = await accounts.create({ email, passwordHash });
    if (!created.ok) throw new Error(`account: ${created.reason}`);
    accountIds.push(created.account.id);
    return created.account.id;
  }

  async function newCharacter(accountId: string, base: string): Promise<CharacterRecord> {
    const name = `${base}${letters()}`;
    const made = await characters.create(
      {
        accountId,
        name,
        nameKey: characterNameKey(name),
        classId: TEST_CLASS.id,
        zoneId: ZONE,
        x: OPEN_ZONE.spawn_point.x,
        z: OPEN_ZONE.spawn_point.z,
        hp: TEST_CLASS.base_hp,
        mp: TEST_CLASS.base_mp,
      },
      3,
    );
    if (!made.ok) throw new Error(`character: ${made.reason}`);
    return made.character;
  }

  it('a gm bans an offline player: sanction, sessions revoked (refresh refused), audit; lookup and inbox', async () => {
    const auth = createAuthService({
      accounts,
      sessions,
      tokens: createAccessTokenService({ secret: TEST_JWT_SECRET, ttlS: 900, now: Date.now }),
      passwords: fakePasswordHasher(),
      refreshTokenTtlS: 3600,
      refreshReuseGraceS: 10,
      now: Date.now,
      logger: pino({ level: 'silent' }),
    });
    const staffId = await newAccount(testEmail('m412gm'), 'x');
    await database.db.update(account).set({ role: 'gm' }).where(eq(account.id, staffId));
    const staffCharacter = await newCharacter(staffId, 'Spravce');

    const playerEmail = testEmail('m412ban');
    const password = testPassword();
    const playerId = await newAccount(playerEmail, `fake$${password}`);
    const playerCharacter = await newCharacter(playerId, 'Hrac');
    const login = await auth.login(playerEmail, password);
    if (!login.ok) throw new Error('login failed');
    const report = await bugReports.insert(
      reportInput(playerId, { characterId: playerCharacter.id, description: 'Padá mi hra.' }),
      new Date(),
    );

    const staff = await joinAs(harness, staffCharacter);
    const { entityId } = await staff.log.next<SelfMessage>('self');
    await eventually(() => expect(playerOf(staff.room, entityId)).toBeDefined());
    const send = async (payload: GmCommandPayload): Promise<GmResultMessage> => {
      const count = staff.log.all('gm_result').length + 1;
      staff.room.send('gm_command', payload);
      const result = await staff.log.next<GmResultMessage>('gm_result', count, 5000);
      await sleep(PACE_MS);
      return result;
    };

    expect(
      await send({ cmd: 'ban', target: playerCharacter.name, days: 2, reason: 'Podvody' }),
    ).toMatchObject({ ok: true, params: { name: playerCharacter.name, days: 2 } });

    const [row] = await database.db.select().from(account).where(eq(account.id, playerId));
    expect(row?.bannedUntil?.getTime()).toBeGreaterThan(Date.now() + 2 * 86_400_000 - 60_000);
    expect(await auth.refresh(login.session.refreshToken)).toMatchObject({ ok: false });
    expect(await auth.login(playerEmail, password)).toEqual({ ok: false, error: 'account_banned' });
    const [sanction] = await moderation.listSanctions(playerId);
    expect(sanction).toMatchObject({
      kind: 'ban',
      reason: 'Podvody',
      createdByAccountId: staffId,
      createdByLabel: `gm:${staffCharacter.name}`,
    });
    const [audit] = await moderation.listAudit({ limit: 5, targetAccountId: playerId });
    expect(audit).toMatchObject({
      source: 'game',
      actorAccountId: staffId,
      actorRole: 'gm',
      command: 'ban',
      targetLabel: playerCharacter.name,
      params: { target: playerCharacter.name, days: 2, reason: 'Podvody' },
      result: 'ok',
      applied: true,
    });

    expect(await send({ cmd: 'player_lookup', target: playerCharacter.name })).toMatchObject({
      ok: true,
    });
    const found = staff.log.all<GmPlayerMessage>('gm_player').at(-1)!;
    expect(found).toMatchObject({
      name: playerCharacter.name,
      accountRef: playerId.slice(0, 8),
      role: 'player',
      online: false,
      own: false,
      bannedUntil: row?.bannedUntil?.getTime(),
      mutedUntil: null,
    });
    expect(found.sanctions[0]).toMatchObject({ kind: 'ban', by: `gm:${staffCharacter.name}` });
    expect(JSON.stringify(found)).not.toContain('@');

    expect(await send({ cmd: 'bug_reports_list', status: 'all', limit: 50 })).toMatchObject({
      ok: true,
    });
    const page = staff.log.all<GmBugReportsMessage>('gm_bug_reports').at(-1)!;
    expect(page.reports.find((r) => r.id === report.id)).toMatchObject({
      characterName: playerCharacter.name,
      preview: 'Padá mi hra.',
    });
    expect(JSON.stringify(page)).not.toContain(playerEmail);

    expect(await send({ cmd: 'bug_report_mark', id: report.id, status: 'seen' })).toMatchObject({
      ok: true,
    });
    expect(staff.log.all<GmBugReportMessage>('gm_bug_report').at(-1)?.report).toMatchObject({
      id: report.id,
      status: 'seen',
    });
    expect((await bugReports.findById(report.id))?.status).toBe('seen');

    expect(await send({ cmd: 'unban', target: playerCharacter.name })).toMatchObject({ ok: true });
    expect((await auth.login(playerEmail, password)).ok).toBe(true);
  }, 30_000);

  it('M4.15: super_mode writes its audit rows, also the automatic switch-off on leave', async () => {
    const staffId = await newAccount(testEmail('m415gm'), 'x');
    await database.db.update(account).set({ role: 'admin' }).where(eq(account.id, staffId));
    const staff = await joinAs(harness, await newCharacter(staffId, 'Zkouseni'));
    const { entityId } = await staff.log.next<SelfMessage>('self');
    await eventually(() => expect(playerOf(staff.room, entityId)).toBeDefined());
    staff.room.send('gm_command', { cmd: 'super_mode', speed: true, oneHit: true });
    expect(await staff.log.next<GmResultMessage>('gm_result', 1, 5000)).toMatchObject({
      ok: true,
      params: { speed: 'on', health: 'off', oneHit: 'on' },
    });
    await staff.room.leave(true);
    await eventually(async () => {
      const rows = (await moderation.listAudit({ limit: 50 })).filter(
        (row) => row.actorAccountId === staffId,
      );
      expect(rows.map((row) => [row.command, row.params, row.result, row.applied])).toEqual([
        ['super_mode', { speed: false, health: false, oneHit: false, by: 'left' }, 'ok', true],
        ['super_mode', { speed: true, health: false, oneHit: true }, 'ok', true],
      ]);
    });
  }, 30_000);
});
