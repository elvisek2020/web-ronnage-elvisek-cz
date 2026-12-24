/**
 * M4.7 (docs/milestones/M4.7.md §4.2, §12.1): contract cases of the room-facing
 * `ModerationRepository`, shared by the memory repository (moderation-repository.test.ts) and the
 * Drizzle one on PostgreSQL (moderation.db.test.ts). Not a test file itself. When a case and the
 * documentation in src/moderation/types.ts disagree, the documentation wins.
 *
 * Every case creates its own accounts and random name keys, so the cases also run against a
 * persistent database shared with other test files and earlier runs.
 */
import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  PERMANENT_BAN_UNTIL,
  type AccountRole,
  type AuditEntryInput,
  type AuditRecord,
  type ModerationActor,
  type ModerationRepository,
  type NewPlayerReportInput,
  type NewSanctionInput,
  type PlayerReportRecord,
  type SanctionRecord,
} from '../src/moderation/types';

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 3600 * 1000;

/** 2026-12-20T12:00:00Z: the wall clock of the cases (every method takes `now` explicitly). */
export const CASE_NOW_MS = Date.UTC(2026, 11, 20, 12, 0, 0);
export const caseNow = (offsetMs = 0) => new Date(CASE_NOW_MS + offsetMs);

/** A random lower-case letter key (`characterNameKey` of itself), unique across runs. */
export function randomNameKey(prefix = 'hrac'): string {
  const letters = 'abcdefghijklmnopqrstuvwxyz';
  const bytes = randomBytes(10);
  let suffix = '';
  for (const byte of bytes) suffix += letters[byte % letters.length];
  return `${prefix}${suffix}`;
}

export const GM_ACTOR: ModerationActor = { accountId: null, label: 'cli:test' };

export function auditInput(overrides: Partial<AuditEntryInput> = {}): AuditEntryInput {
  return {
    source: 'cli',
    actorAccountId: null,
    actorLabel: 'cli:test',
    actorRole: null,
    command: 'mute',
    targetAccountId: null,
    targetLabel: null,
    params: {},
    result: 'ok',
    applied: true,
    ...overrides,
  };
}

export function muteInput(
  accountId: string,
  expiresAt: Date | null,
  overrides: Partial<NewSanctionInput> = {},
): NewSanctionInput {
  return {
    accountId,
    kind: 'mute',
    reason: 'Spam v Okolí.',
    expiresAt,
    by: GM_ACTOR,
    ...overrides,
  };
}

export function playerReportInput(
  reporterAccountId: string,
  targetAccountId: string,
  overrides: Partial<NewPlayerReportInput> = {},
): NewPlayerReportInput {
  return {
    reporterAccountId,
    reporterCharacterId: null,
    targetAccountId,
    targetCharacterId: null,
    targetName: 'Zlobivec',
    category: 'spam',
    note: 'Píše pořád to samé.',
    zoneId: 'zone.vale',
    context: [
      { ts: CASE_NOW_MS - 2 * MINUTE_MS, channel: 'say', from: 'Zlobivec', text: 'Kupte zlato!' },
      {
        ts: CASE_NOW_MS - MINUTE_MS,
        channel: 'whisper',
        from: 'Zlobivec',
        to: 'Hlasatel',
        text: 'Ahoj „příteli“ \\ "uvozovky"',
      },
    ],
    ...overrides,
  };
}

export interface ModerationRepoHarness {
  readonly repo: ModerationRepository;
  /** A new existing account: role `player`, no ban, no sanctions, no blocks. */
  newAccount(): Promise<string>;
  /** A well-formed id that names no account. */
  missingAccountId(): Promise<string>;
  setRole(accountId: string, role: AccountRole): Promise<void>;
  setBannedUntil(accountId: string, until: Date | null): Promise<void>;
  /** The account owns a character with this name key (its current name). */
  addCharacterNameKey(accountId: string, nameKey: string): Promise<void>;
  /** M4.11: the account's character with this name key is soft-deleted (the name is free again). */
  deleteCharacterNameKey(accountId: string, nameKey: string): Promise<void>;
  /** Audit rows whose `target_account_id` is the account, oldest first. */
  auditFor(targetAccountId: string): Promise<AuditRecord[]>;
  /** Sanctions of the account, oldest first. */
  sanctionsOf(accountId: string): Promise<SanctionRecord[]>;
  /** Stored reports of the reporter, oldest first. */
  reportsOf(reporterAccountId: string): Promise<PlayerReportRecord[]>;
  /**
   * M4.12: a character of the account with this name (letters only); returns its id. Level and
   * class default to 1 and `class.warden`.
   */
  addCharacter(
    accountId: string,
    name: string,
    options?: { level?: number; classId?: string },
  ): Promise<string>;
  /** M4.12: the stored `account.banned_until` (also a past value), null = none. */
  storedBannedUntil(accountId: string): Promise<Date | null>;
  /**
   * Marks a report resolved at `at` (the room-facing interface cannot); absent = the retention
   * cases that need it are skipped.
   */
  resolveReport?: (id: string, status: 'actioned' | 'dismissed', at: Date) => Promise<void>;
}

const byAccountId = <T extends { accountId: string }>(a: T, b: T) =>
  a.accountId < b.accountId ? -1 : a.accountId > b.accountId ? 1 : 0;

export function describeModerationRepository(
  name: string,
  create: () => Promise<ModerationRepoHarness>,
  options: { readonly skip?: boolean } = {},
): void {
  describe.skipIf(options.skip === true)(name, () => {
    describe('status', () => {
      it('joinProfile: unknown account → null; a new account is a player without sanctions', async () => {
        const h = await create();
        expect(await h.repo.joinProfile(await h.missingAccountId(), caseNow())).toBeNull();
        const id = await h.newAccount();
        expect(await h.repo.joinProfile(id, caseNow())).toEqual({
          accountId: id,
          role: 'player',
          bannedUntil: null,
          mute: null,
          blocks: [],
          kind: 'player',
        });
      });

      it('roleOf reads the current role; unknown account → null', async () => {
        const h = await create();
        const id = await h.newAccount();
        expect(await h.repo.roleOf(id)).toBe('player');
        await h.setRole(id, 'gm');
        expect(await h.repo.roleOf(id)).toBe('gm');
        await h.setRole(id, 'admin');
        expect(await h.repo.roleOf(id)).toBe('admin');
        expect((await h.repo.joinProfile(id, caseNow()))?.role).toBe('admin');
        expect(await h.repo.roleOf(await h.missingAccountId())).toBeNull();
      });

      it('staffStatusOf reads role and the ban in force at `now`; unknown account → null', async () => {
        const h = await create();
        const id = await h.newAccount();
        expect(await h.repo.staffStatusOf(id, caseNow())).toEqual({
          role: 'player',
          bannedUntil: null,
        });
        await h.setRole(id, 'admin');
        const until = caseNow(DAY_MS);
        await h.setBannedUntil(id, until);
        const banned = await h.repo.staffStatusOf(id, caseNow());
        expect(banned?.role).toBe('admin');
        expect(banned?.bannedUntil?.getTime()).toBe(until.getTime());
        expect(await h.repo.staffStatusOf(id, until)).toEqual({ role: 'admin', bannedUntil: null });
        expect(await h.repo.staffStatusOf(await h.missingAccountId(), caseNow())).toBeNull();
      });

      it('bannedUntil only when it lies after `now`', async () => {
        const h = await create();
        const id = await h.newAccount();
        const until = caseNow(DAY_MS);
        await h.setBannedUntil(id, until);
        expect((await h.repo.joinProfile(id, caseNow()))?.bannedUntil?.getTime()).toBe(
          until.getTime(),
        );
        expect((await h.repo.joinProfile(id, until))?.bannedUntil).toBeNull();
        expect((await h.repo.joinProfile(id, caseNow(2 * DAY_MS)))?.bannedUntil).toBeNull();
        const [status] = await h.repo.statuses([id], caseNow());
        expect(status?.bannedUntil?.getTime()).toBe(until.getTime());
        expect((await h.repo.statuses([id], caseNow(2 * DAY_MS)))[0]?.bannedUntil).toBeNull();
      });

      it('statuses: many accounts in one call, unknown ids omitted, empty input → []', async () => {
        const h = await create();
        const a = await h.newAccount();
        const b = await h.newAccount();
        const missing = await h.missingAccountId();
        await h.setRole(b, 'gm');
        await h.repo.mute(muteInput(a, null), auditInput({ targetAccountId: a }), caseNow());
        const statuses = (await h.repo.statuses([a, missing, b], caseNow())).sort(byAccountId);
        expect(statuses).toEqual(
          [
            { accountId: a, role: 'player', bannedUntil: null, mute: { until: null } },
            { accountId: b, role: 'gm', bannedUntil: null, mute: null },
          ].sort(byAccountId),
        );
        expect(await h.repo.statuses([], caseNow())).toEqual([]);
        expect(await h.repo.statuses([missing], caseNow())).toEqual([]);
      });
    });

    describe('mutes', () => {
      it('mute stores the sanction and appends the audit row', async () => {
        const h = await create();
        const id = await h.newAccount();
        const now = caseNow();
        const until = caseNow(10 * MINUTE_MS);
        const audit = auditInput({
          targetAccountId: id,
          targetLabel: 'Zlobivec',
          params: { minutes: 10, reason: 'Spam v Okolí.' },
        });
        const sanction = await h.repo.mute(muteInput(id, until), audit, now);
        expect(sanction).toMatchObject({
          accountId: id,
          kind: 'mute',
          reason: 'Spam v Okolí.',
          createdByAccountId: null,
          createdByLabel: 'cli:test',
          revokedAt: null,
          revokedByLabel: null,
          version: 1,
        });
        expect(sanction.createdAt.getTime()).toBe(now.getTime());
        expect(sanction.expiresAt?.getTime()).toBe(until.getTime());
        expect(await h.sanctionsOf(id)).toEqual([sanction]);
        const rows = await h.auditFor(id);
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject(audit);
        expect(rows[0]?.createdAt.getTime()).toBe(now.getTime());
      });

      it('the active mute with the latest end wins; expired ones are ignored; permanent beats all', async () => {
        const h = await create();
        const id = await h.newAccount();
        const muteOf = async (now: Date) => ({
          join: (await h.repo.joinProfile(id, now))?.mute ?? null,
          poll: (await h.repo.statuses([id], now))[0]?.mute ?? null,
        });
        const audit = auditInput({ targetAccountId: id });
        expect(await muteOf(caseNow())).toEqual({ join: null, poll: null });

        // Already expired at `now`.
        await h.repo.mute(muteInput(id, caseNow(-MINUTE_MS)), audit, caseNow(-2 * MINUTE_MS));
        expect(await muteOf(caseNow())).toEqual({ join: null, poll: null });

        const short = caseNow(10 * MINUTE_MS);
        const long = caseNow(60 * MINUTE_MS);
        await h.repo.mute(muteInput(id, long), audit, caseNow());
        await h.repo.mute(muteInput(id, short), audit, caseNow());
        expect(await muteOf(caseNow())).toEqual({ join: { until: long }, poll: { until: long } });
        // Exactly at the end the mute is over.
        expect(await muteOf(long)).toEqual({ join: null, poll: null });

        await h.repo.mute(muteInput(id, null), audit, caseNow());
        expect(await muteOf(caseNow())).toEqual({
          join: { until: null },
          poll: { until: null },
        });
        expect(await muteOf(caseNow(365 * DAY_MS))).toEqual({
          join: { until: null },
          poll: { until: null },
        });
      });

      it('unmute revokes every active mute (not expired ones), appends audit each time', async () => {
        const h = await create();
        const id = await h.newAccount();
        const other = await h.newAccount();
        const audit = auditInput({ targetAccountId: id, command: 'unmute' });
        const expired = await h.repo.mute(
          muteInput(id, caseNow(-MINUTE_MS)),
          audit,
          caseNow(-2 * MINUTE_MS),
        );
        const timed = await h.repo.mute(muteInput(id, caseNow(MINUTE_MS)), audit, caseNow());
        const permanent = await h.repo.mute(muteInput(id, null), audit, caseNow());
        const foreign = await h.repo.mute(
          muteInput(other, null),
          auditInput({ targetAccountId: other }),
          caseNow(),
        );
        const by: ModerationActor = { accountId: null, label: 'cli:night-shift' };
        const unmuteAt = caseNow(30_000);
        expect(await h.repo.unmute(id, by, audit, unmuteAt)).toBe(2);
        expect((await h.repo.joinProfile(id, unmuteAt))?.mute).toBeNull();
        expect((await h.repo.joinProfile(other, unmuteAt))?.mute).toEqual({ until: null });

        const after = new Map((await h.sanctionsOf(id)).map((s) => [s.id, s]));
        expect(after.get(expired.id)).toMatchObject({ revokedAt: null, version: 1 });
        for (const revoked of [timed, permanent]) {
          expect(after.get(revoked.id)).toMatchObject({
            revokedByLabel: 'cli:night-shift',
            version: 2,
          });
          expect(after.get(revoked.id)?.revokedAt?.getTime()).toBe(unmuteAt.getTime());
        }
        expect((await h.sanctionsOf(other)).map((s) => s.id)).toEqual([foreign.id]);

        expect(await h.repo.unmute(id, by, audit, unmuteAt)).toBe(0);
        // 3 mutes + 2 unmutes, each with its own audit row.
        expect(await h.auditFor(id)).toHaveLength(5);
      });
    });

    describe('blocks', () => {
      const blockInput = (accountId: string, blockedAccountId: string, nameKey: string) => ({
        accountId,
        blockedAccountId,
        blockedName: nameKey.charAt(0).toUpperCase() + nameKey.slice(1),
        blockedNameKey: nameKey,
      });

      it('block → ok, again → already; listBlocks and joinProfile list them oldest first', async () => {
        const h = await create();
        const owner = await h.newAccount();
        const a = await h.newAccount();
        const b = await h.newAccount();
        const keyA = randomNameKey();
        const keyB = randomNameKey();
        expect(await h.repo.block(blockInput(owner, b, keyB), 100, caseNow())).toBe('ok');
        expect(await h.repo.block(blockInput(owner, a, keyA), 100, caseNow(1000))).toBe('ok');
        expect(await h.repo.block(blockInput(owner, b, keyB), 100, caseNow(2000))).toBe('already');
        const expected = [
          { blockedAccountId: b, blockedName: blockInput(owner, b, keyB).blockedName },
          { blockedAccountId: a, blockedName: blockInput(owner, a, keyA).blockedName },
        ];
        const listed = await h.repo.listBlocks(owner);
        expect(listed).toMatchObject(expected);
        expect(listed.map((block) => block.createdAt.getTime())).toEqual([
          CASE_NOW_MS,
          CASE_NOW_MS + 1000,
        ]);
        expect((await h.repo.joinProfile(owner, caseNow()))?.blocks).toEqual(listed);
        // Blocks are one-directional.
        expect(await h.repo.listBlocks(b)).toEqual([]);
      });

      it('limit: `max` rows per account; an existing pair still answers already', async () => {
        const h = await create();
        const owner = await h.newAccount();
        const targets = [await h.newAccount(), await h.newAccount(), await h.newAccount()];
        const keys = targets.map(() => randomNameKey());
        expect(await h.repo.block(blockInput(owner, targets[0]!, keys[0]!), 2, caseNow())).toBe(
          'ok',
        );
        expect(await h.repo.block(blockInput(owner, targets[1]!, keys[1]!), 2, caseNow())).toBe(
          'ok',
        );
        expect(await h.repo.block(blockInput(owner, targets[2]!, keys[2]!), 2, caseNow())).toBe(
          'limit',
        );
        expect(await h.repo.block(blockInput(owner, targets[0]!, keys[0]!), 2, caseNow())).toBe(
          'already',
        );
        expect(await h.repo.listBlocks(owner)).toHaveLength(2);
      });

      it('concurrent blocks of one account never exceed the limit', async () => {
        const h = await create();
        const owner = await h.newAccount();
        const targets = await Promise.all(Array.from({ length: 8 }, () => h.newAccount()));
        const results = await Promise.all(
          targets.map((target) =>
            h.repo.block(blockInput(owner, target, randomNameKey()), 3, caseNow()),
          ),
        );
        expect(results.filter((r) => r === 'ok')).toHaveLength(3);
        expect(results.filter((r) => r === 'limit')).toHaveLength(5);
        expect(await h.repo.listBlocks(owner)).toHaveLength(3);
      });

      it('unblock by the stored name key or by the current name of the blocked account', async () => {
        const h = await create();
        const owner = await h.newAccount();
        const bystander = await h.newAccount();
        const renamed = await h.newAccount();
        const plain = await h.newAccount();
        const oldKey = randomNameKey('stary');
        const newKey = randomNameKey('novy');
        const plainKey = randomNameKey();
        await h.addCharacterNameKey(renamed, newKey);
        await h.repo.block(blockInput(owner, renamed, oldKey), 100, caseNow());
        await h.repo.block(blockInput(owner, plain, plainKey), 100, caseNow());
        await h.repo.block(blockInput(bystander, renamed, oldKey), 100, caseNow());

        expect(await h.repo.unblock(owner, randomNameKey())).toBe('not_blocked');
        // The blocked account's character is now called `newKey`.
        expect(await h.repo.unblock(owner, newKey)).toBe('ok');
        expect(await h.repo.unblock(owner, oldKey)).toBe('not_blocked');
        expect(await h.repo.unblock(owner, plainKey)).toBe('ok');
        expect(await h.repo.listBlocks(owner)).toEqual([]);
        // Another account's block of the same player is untouched.
        expect((await h.repo.listBlocks(bystander)).map((b) => b.blockedAccountId)).toEqual([
          renamed,
        ]);
      });

      it('unblock of a reused name keeps the block on the account that deleted the name (M4.11)', async () => {
        const h = await create();
        const owner = await h.newAccount();
        const former = await h.newAccount();
        const reuser = await h.newAccount();
        const reusedKey = randomNameKey('lada');
        const altKey = randomNameKey('bara');
        // `former` had `reusedKey` and deleted it; `reuser` took the free name.
        await h.addCharacterNameKey(former, reusedKey);
        await h.addCharacterNameKey(former, altKey);
        await h.deleteCharacterNameKey(former, reusedKey);
        await h.addCharacterNameKey(reuser, reusedKey);
        await h.repo.block(blockInput(owner, former, altKey), 100, caseNow());

        // Only the deleted character carried the name: nothing to unblock.
        expect(await h.repo.unblock(owner, reusedKey)).toBe('not_blocked');
        await h.repo.block(blockInput(owner, reuser, reusedKey), 100, caseNow());
        expect(await h.repo.unblock(owner, reusedKey)).toBe('ok');
        expect((await h.repo.listBlocks(owner)).map((b) => b.blockedAccountId)).toEqual([former]);
        // The live alt still unblocks the former owner.
        expect(await h.repo.unblock(owner, altKey)).toBe('ok');
        expect(await h.repo.listBlocks(owner)).toEqual([]);
      });
    });

    describe('audit', () => {
      it('appendAudit stores every field and returns increasing ids', async () => {
        const h = await create();
        const actor = await h.newAccount();
        const target = await h.newAccount();
        const first = auditInput({
          source: 'game',
          actorAccountId: actor,
          actorLabel: 'gm:Strážce',
          actorRole: 'gm',
          command: 'kick',
          targetAccountId: target,
          targetLabel: 'Zlobivec',
          params: { reason: 'Obtěžování', nested: { minutes: 5 } },
          result: 'protected',
          applied: false,
        });
        const a = await h.repo.appendAudit(first, caseNow());
        const b = await h.repo.appendAudit(
          auditInput({ targetAccountId: target, command: 'announce' }),
          caseNow(1),
        );
        expect(a).toMatchObject(first);
        expect(a.createdAt.getTime()).toBe(CASE_NOW_MS);
        expect(b.id).toBeGreaterThan(a.id);
        expect(await h.auditFor(target)).toEqual([a, b]);
      });

      it('listAnnouncements: applied announce rows only, newest first, limited (M4.12 round 2)', async () => {
        const h = await create();
        const marker = `oznameni-${Math.random().toString(36).slice(2, 10)}`;
        const add = (text: string, applied: boolean, at: number, command = 'announce') =>
          h.repo.appendAudit(
            auditInput({ source: 'game', command, params: { text: `${marker} ${text}` }, applied }),
            caseNow(at),
          );
        const first = await add('prvni', true, 1);
        await add('odmitnute', false, 2);
        await add('jiny prikaz', true, 3, 'kick');
        const second = await add('druhe', true, 4);
        const mine = (await h.repo.listAnnouncements(50)).filter(
          (row) => typeof row.params.text === 'string' && row.params.text.startsWith(marker),
        );
        expect(mine).toEqual([second, first]);
        expect(await h.repo.listAnnouncements(1)).toHaveLength(1);
      });
    });

    describe('reports', () => {
      it('insertReport stores the report as new with its context; countReportsSince', async () => {
        const h = await create();
        const reporter = await h.newAccount();
        const target = await h.newAccount();
        const input = playerReportInput(reporter, target);
        const record = await h.repo.insertReport(input, caseNow());
        expect(record).toMatchObject({
          ...input,
          status: 'new',
          resolvedAt: null,
          resolvedBy: null,
          resolutionNote: null,
          version: 1,
        });
        expect(record.createdAt.getTime()).toBe(CASE_NOW_MS);
        expect(record.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
        expect(await h.reportsOf(reporter)).toEqual([record]);

        await h.repo.insertReport(
          playerReportInput(reporter, target, { note: null, context: [], zoneId: null }),
          caseNow(30 * MINUTE_MS),
        );
        await h.repo.insertReport(playerReportInput(target, reporter), caseNow(30 * MINUTE_MS));
        expect(await h.repo.countReportsSince(reporter, caseNow())).toBe(2);
        expect(await h.repo.countReportsSince(reporter, caseNow(1))).toBe(1);
        expect(await h.repo.countReportsSince(reporter, caseNow(30 * MINUTE_MS + 1))).toBe(0);
        expect(await h.repo.countReportsSince(target, caseNow(-DAY_MS))).toBe(1);
      });

      it('deleteResolvedReportsBefore never deletes new reports', async () => {
        const h = await create();
        const reporter = await h.newAccount();
        const target = await h.newAccount();
        const record = await h.repo.insertReport(
          playerReportInput(reporter, target),
          caseNow(-400 * DAY_MS),
        );
        await h.repo.deleteResolvedReportsBefore(caseNow(DAY_MS));
        expect((await h.reportsOf(reporter)).map((r) => r.id)).toEqual([record.id]);
      });

      it('deleteResolvedReportsBefore deletes resolved reports resolved before the cut-off', async (context) => {
        const h = await create();
        if (!h.resolveReport) {
          context.skip();
          return;
        }
        const reporter = await h.newAccount();
        const target = await h.newAccount();
        // Far in the past, so no other row of a shared database is resolved before the cut-off
        // except leftovers of this very case.
        const base = Date.UTC(1990, 0, 1) + Math.floor(Math.random() * 1000) * DAY_MS;
        const oldActioned = await h.repo.insertReport(
          playerReportInput(reporter, target),
          new Date(base - DAY_MS),
        );
        const oldDismissed = await h.repo.insertReport(
          playerReportInput(reporter, target),
          new Date(base - DAY_MS),
        );
        const edge = await h.repo.insertReport(
          playerReportInput(reporter, target),
          new Date(base - DAY_MS),
        );
        const fresh = await h.repo.insertReport(
          playerReportInput(reporter, target),
          new Date(base - DAY_MS),
        );
        await h.resolveReport(oldActioned.id, 'actioned', new Date(base - 1));
        await h.resolveReport(oldDismissed.id, 'dismissed', new Date(base - MINUTE_MS));
        await h.resolveReport(edge.id, 'actioned', new Date(base));
        expect(await h.repo.deleteResolvedReportsBefore(new Date(base))).toBeGreaterThanOrEqual(2);
        expect((await h.reportsOf(reporter)).map((r) => r.id).sort()).toEqual(
          [edge.id, fresh.id].sort(),
        );
      });
    });

    describe('M4.12 account lookup and bans', () => {
      const capital = (key: string) => key.charAt(0).toUpperCase() + key.slice(1);

      it('findCharacterAccount: unknown name → null; the character with role, ban and mute', async () => {
        const h = await create();
        expect(await h.repo.findCharacterAccount(randomNameKey('nikdo'), caseNow())).toBeNull();
        const id = await h.newAccount();
        const key = randomNameKey('hledany');
        const characterId = await h.addCharacter(id, capital(key), {
          level: 7,
          classId: 'class.mystic',
        });
        expect(await h.repo.findCharacterAccount(key, caseNow())).toEqual({
          characterId,
          name: capital(key),
          level: 7,
          classId: 'class.mystic',
          accountId: id,
          role: 'player',
          bannedUntil: null,
          mute: null,
          deleted: false,
          otherAccountIds: [],
        });
        await h.setRole(id, 'gm');
        await h.setBannedUntil(id, caseNow(DAY_MS));
        await h.repo.mute(muteInput(id, null), auditInput({ targetAccountId: id }), caseNow());
        expect(await h.repo.findCharacterAccount(key, caseNow())).toMatchObject({
          role: 'gm',
          bannedUntil: caseNow(DAY_MS),
          mute: { until: null },
        });
        // A past ban is no ban.
        await h.setBannedUntil(id, caseNow(-MINUTE_MS));
        expect((await h.repo.findCharacterAccount(key, caseNow()))?.bannedUntil).toBeNull();
      });

      it('findCharacterAccount: a deleted character still resolves until its name is reused (M4.11)', async () => {
        const h = await create();
        const former = await h.newAccount();
        const reuser = await h.newAccount();
        const key = randomNameKey('smazany');
        await h.addCharacter(former, capital(key));
        await h.deleteCharacterNameKey(former, key);
        // Deleting a character never dodges a sanction.
        expect(await h.repo.findCharacterAccount(key, caseNow())).toMatchObject({
          accountId: former,
          deleted: true,
          otherAccountIds: [],
        });
        await h.addCharacter(reuser, capital(key));
        // The live owner wins, but the record tells that the name changed hands.
        expect(await h.repo.findCharacterAccount(key, caseNow())).toMatchObject({
          accountId: reuser,
          deleted: false,
          otherAccountIds: [former],
        });
        // An account reference reaches the former owner (and only an account that had the name).
        const ref = (id: string) => id.slice(0, 8);
        expect(await h.repo.findCharacterAccount(key, caseNow(), ref(former))).toMatchObject({
          accountId: former,
          deleted: true,
          otherAccountIds: [reuser],
        });
        expect((await h.repo.findCharacterAccount(key, caseNow(), ref(reuser)))?.accountId).toBe(
          reuser,
        );
        const stranger = await h.newAccount();
        expect(await h.repo.findCharacterAccount(key, caseNow(), ref(stranger))).toBeNull();
      });

      it('ban: sanction + audit, banned_until only ever extended; unban revokes and clears', async () => {
        const h = await create();
        const id = await h.newAccount();
        const by: ModerationActor = { accountId: null, label: 'gm:Strazce' };
        const week = caseNow(7 * DAY_MS);
        const sanction = await h.repo.ban(
          { accountId: id, kind: 'ban', reason: 'Podvody', expiresAt: week, by },
          auditInput({ command: 'ban', targetAccountId: id, params: { days: 7 } }),
          caseNow(),
        );
        expect(sanction).toMatchObject({
          accountId: id,
          kind: 'ban',
          reason: 'Podvody',
          expiresAt: week,
          createdByLabel: 'gm:Strazce',
          revokedAt: null,
        });
        expect(await h.storedBannedUntil(id)).toEqual(week);
        expect((await h.repo.staffStatusOf(id, caseNow()))?.bannedUntil).toEqual(week);
        // A shorter ban never shortens a longer one.
        await h.repo.ban(
          { accountId: id, kind: 'ban', reason: null, expiresAt: caseNow(DAY_MS), by },
          auditInput({ command: 'ban', targetAccountId: id }),
          caseNow(),
        );
        expect(await h.storedBannedUntil(id)).toEqual(week);
        await h.repo.ban(
          { accountId: id, kind: 'ban', reason: null, expiresAt: null, by },
          auditInput({ command: 'ban', targetAccountId: id }),
          caseNow(),
        );
        expect(await h.storedBannedUntil(id)).toEqual(PERMANENT_BAN_UNTIL);
        expect((await h.auditFor(id)).map((a) => a.command)).toEqual(['ban', 'ban', 'ban']);

        const revoked = await h.repo.unban(
          id,
          { accountId: null, label: 'gm:Vrchni' },
          auditInput({ command: 'unban', targetAccountId: id }),
          caseNow(MINUTE_MS),
        );
        expect(revoked).toBe(3);
        expect(await h.storedBannedUntil(id)).toBeNull();
        expect((await h.repo.staffStatusOf(id, caseNow(MINUTE_MS)))?.bannedUntil).toBeNull();
        for (const row of await h.sanctionsOf(id)) {
          expect(row).toMatchObject({ revokedByLabel: 'gm:Vrchni', version: 2 });
        }
        expect((await h.auditFor(id)).map((a) => a.command)).toEqual([
          'ban',
          'ban',
          'ban',
          'unban',
        ]);
      });

      it('listSanctions: newest first, mutes and bans, optional limit', async () => {
        const h = await create();
        const id = await h.newAccount();
        expect(await h.repo.listSanctions(id)).toEqual([]);
        for (let i = 0; i < 4; i++) {
          await h.repo.mute(
            muteInput(id, caseNow(DAY_MS), { reason: `r${i}` }),
            auditInput({ targetAccountId: id }),
            caseNow(i * MINUTE_MS),
          );
        }
        await h.repo.ban(
          { accountId: id, kind: 'ban', reason: 'konec', expiresAt: null, by: GM_ACTOR },
          auditInput({ command: 'ban', targetAccountId: id }),
          caseNow(10 * MINUTE_MS),
        );
        const all = await h.repo.listSanctions(id);
        expect(all.map((row) => row.reason)).toEqual(['konec', 'r3', 'r2', 'r1', 'r0']);
        expect((await h.repo.listSanctions(id, 2)).map((row) => row.reason)).toEqual([
          'konec',
          'r3',
        ]);
        expect(await h.repo.listSanctions(await h.missingAccountId(), 5)).toEqual([]);
      });
    });
  });
}
