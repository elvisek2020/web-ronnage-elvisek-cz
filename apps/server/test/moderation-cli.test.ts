/**
 * M4.7 (docs/milestones/M4.7.md §8, §12.1): the operator CLI `moderation` against a fake
 * ModerationAdminRepository – parsing, usage errors (exit 2), formatting, `--json`, audit rows of
 * mutating commands, terminal safety and no e-mail address in any output. The real entry point
 * against PostgreSQL is covered by moderation.db.test.ts.
 */
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { PasswordChanges } from '../src/auth/password-changes';
import { createGuestDoor } from '../src/guests/door';
import {
  EXIT_ERROR,
  EXIT_OK,
  EXIT_USAGE,
  MODERATION_USAGE,
  parseModerationArgs,
  parseOperatorText,
  parseTarget,
  runModerationCli,
  safeErrorMessage,
  type ModerationCliDeps,
} from '../src/cli/moderation-command';
import {
  PERMANENT_BAN_UNTIL,
  type AccountRole,
  type AuditEntryInput,
  type AuditRecord,
  type BlockRecord,
  type ModerationAdminRepository,
  type ModerationTargetRef,
  type NewPlayerReportInput,
  type PlayerReportRecord,
  type SanctionRecord,
} from '../src/moderation/types';
import { playerReportInput } from './moderation-repository-cases';

const NOW_MS = Date.UTC(2026, 11, 21, 9, 30, 0);
const MINUTE_MS = 60_000;
const DAY_MS = 24 * 3600 * 1000;
const EMAIL = 'tajna.adresa@ronnage.test';

interface FakeAccount {
  id: string;
  email: string;
  role: AccountRole;
  bannedUntil: Date | null;
  sessionsRevoked: boolean;
  bot?: boolean;
  guest?: boolean;
}

/** A small in-memory admin repository with just enough semantics for the CLI. */
function fakeRepository() {
  const accounts = new Map<string, FakeAccount>();
  const characters = new Map<string, { id: string; name: string; accountId: string }>();
  const sanctions: SanctionRecord[] = [];
  const audit: AuditRecord[] = [];
  const reports: PlayerReportRecord[] = [];
  let failNext: Error | null = null;

  const maybeFail = () => {
    if (failNext !== null) {
      const error = failNext;
      failNext = null;
      throw error;
    }
  };
  const appendAudit = (entry: AuditEntryInput, now: Date): AuditRecord => {
    const record: AuditRecord = { ...entry, id: audit.length + 1, createdAt: now };
    audit.push(record);
    return record;
  };
  const isActive = (s: SanctionRecord, now: Date) =>
    s.revokedAt === null && (s.expiresAt === null || s.expiresAt.getTime() > now.getTime());
  const status = (account: FakeAccount, now: Date) => {
    const mutes = sanctions.filter((s) => s.accountId === account.id && s.kind === 'mute');
    const active = mutes.filter((s) => isActive(s, now));
    return {
      accountId: account.id,
      role: account.role,
      bannedUntil:
        account.bannedUntil && account.bannedUntil.getTime() > now.getTime()
          ? account.bannedUntil
          : null,
      mute:
        active.length === 0
          ? null
          : active.some((s) => s.expiresAt === null)
            ? { until: null }
            : { until: new Date(Math.max(...active.map((s) => s.expiresAt!.getTime()))) },
    };
  };
  const revoke = (accountId: string, kind: 'mute' | 'ban', label: string, now: Date) => {
    let n = 0;
    for (const [index, s] of sanctions.entries()) {
      if (s.accountId === accountId && s.kind === kind && isActive(s, now)) {
        sanctions[index] = { ...s, revokedAt: now, revokedByLabel: label, version: s.version + 1 };
        n += 1;
      }
    }
    return n;
  };
  const notUsed = (): never => {
    throw new Error('not used by the CLI');
  };

  const repo: ModerationAdminRepository = {
    passwordChanges: new PasswordChanges(),
    guests: createGuestDoor(),
    joinProfile(accountId, now) {
      const account = accounts.get(accountId);
      return Promise.resolve(
        account
          ? {
              ...status(account, now),
              blocks: [],
              kind: account.bot ? 'bot' : account.guest ? 'guest' : 'player',
            }
          : null,
      );
    },
    roleOf(accountId) {
      maybeFail();
      return Promise.resolve(accounts.get(accountId)?.role ?? null);
    },
    staffStatusOf: notUsed,
    findCharacterAccount: notUsed,
    listAnnouncements: notUsed,
    statuses(ids, now) {
      maybeFail();
      return Promise.resolve(
        ids.flatMap((id) => {
          const account = accounts.get(id);
          return account ? [status(account, now)] : [];
        }),
      );
    },
    block: notUsed,
    unblock: notUsed,
    listBlocks: (): Promise<BlockRecord[]> => notUsed(),
    mute(input, entry, now) {
      maybeFail();
      appendAudit(entry, now);
      const record: SanctionRecord = {
        id: randomUUID(),
        accountId: input.accountId,
        kind: input.kind,
        reason: input.reason,
        createdAt: now,
        expiresAt: input.expiresAt,
        createdByAccountId: input.by.accountId,
        createdByLabel: input.by.label,
        revokedAt: null,
        revokedByLabel: null,
        version: 1,
      };
      sanctions.push(record);
      return Promise.resolve(record);
    },
    unmute(accountId, by, entry, now) {
      maybeFail();
      appendAudit(entry, now);
      return Promise.resolve(revoke(accountId, 'mute', by.label, now));
    },
    appendAudit(entry, now) {
      maybeFail();
      return Promise.resolve(appendAudit(entry, now));
    },
    insertReport: notUsed,
    countReportsSince: notUsed,
    deleteResolvedReportsBefore: notUsed,
    resolveTarget(ref: ModerationTargetRef) {
      maybeFail();
      if (ref.kind === 'character') {
        const found = characters.get(ref.name.toLowerCase());
        return Promise.resolve(
          found ? { accountId: found.accountId, label: found.name, characterId: found.id } : null,
        );
      }
      const account =
        ref.kind === 'email'
          ? [...accounts.values()].find((a) => a.email.toLowerCase() === ref.email.toLowerCase())
          : accounts.get(ref.accountId);
      return Promise.resolve(
        account
          ? { accountId: account.id, label: `account:${account.id.slice(0, 8)}`, characterId: null }
          : null,
      );
    },
    ban(input, entry, now) {
      maybeFail();
      appendAudit(entry, now);
      const record: SanctionRecord = {
        id: randomUUID(),
        accountId: input.accountId,
        kind: 'ban',
        reason: input.reason,
        createdAt: now,
        expiresAt: input.expiresAt,
        createdByAccountId: null,
        createdByLabel: input.by.label,
        revokedAt: null,
        revokedByLabel: null,
        version: 1,
      };
      sanctions.push(record);
      const account = accounts.get(input.accountId)!;
      const until = input.expiresAt ?? PERMANENT_BAN_UNTIL;
      account.bannedUntil =
        account.bannedUntil && account.bannedUntil > until ? account.bannedUntil : until;
      account.sessionsRevoked = true;
      return Promise.resolve(record);
    },
    unban(accountId, by, entry, now) {
      maybeFail();
      appendAudit(entry, now);
      accounts.get(accountId)!.bannedUntil = null;
      return Promise.resolve(revoke(accountId, 'ban', by.label, now));
    },
    setRole(accountId, role, entry) {
      maybeFail();
      const account = accounts.get(accountId);
      if (!account) return Promise.resolve(null);
      appendAudit(entry, new Date(NOW_MS));
      const previous = account.role;
      account.role = role;
      return Promise.resolve(previous);
    },
    listSanctions(accountId) {
      maybeFail();
      return Promise.resolve(sanctions.filter((s) => s.accountId === accountId).reverse());
    },
    listAudit(filter) {
      maybeFail();
      return Promise.resolve(
        audit
          .filter(
            (a) =>
              filter.targetAccountId === undefined || a.targetAccountId === filter.targetAccountId,
          )
          .reverse()
          .slice(0, filter.limit),
      );
    },
    listReports(filter) {
      maybeFail();
      return Promise.resolve(
        reports
          .filter((r) => filter.status === undefined || r.status === filter.status)
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
          .slice(0, filter.limit),
      );
    },
    findReportsByReference(reference) {
      maybeFail();
      return Promise.resolve(reports.filter((r) => r.id.startsWith(reference)).slice(0, 2));
    },
    resolveReport(id, status, note, by, expectedVersion, now) {
      maybeFail();
      const index = reports.findIndex((r) => r.id === id && r.version === expectedVersion);
      if (index < 0) return Promise.resolve(false);
      reports[index] = {
        ...reports[index]!,
        status,
        resolutionNote: note,
        resolvedBy: by,
        resolvedAt: now,
        version: expectedVersion + 1,
      };
      return Promise.resolve(true);
    },
  };

  return {
    repo,
    accounts,
    sanctions,
    audit,
    reports,
    failNextCall(error: Error) {
      failNext = error;
    },
    addPlayer(name: string, email = `${name.toLowerCase()}@ronnage.test`): FakeAccount {
      const account: FakeAccount = {
        id: randomUUID(),
        email,
        role: 'player',
        bannedUntil: null,
        sessionsRevoked: false,
      };
      accounts.set(account.id, account);
      characters.set(name.toLowerCase(), { id: randomUUID(), name, accountId: account.id });
      return account;
    },
    addReport(
      input: NewPlayerReportInput,
      createdAt: Date,
      id: string = randomUUID(),
    ): PlayerReportRecord {
      const record: PlayerReportRecord = {
        ...input,
        id,
        status: 'new',
        createdAt,
        resolvedAt: null,
        resolvedBy: null,
        resolutionNote: null,
        version: 1,
      };
      reports.push(record);
      return record;
    },
  };
}

function setup() {
  const fake = fakeRepository();
  const output = { out: '', err: '' };
  const deps: ModerationCliDeps = {
    repo: fake.repo,
    now: () => NOW_MS,
    out: (text) => {
      output.out += text;
    },
    err: (text) => {
      output.err += text;
    },
  };
  const run = async (...argv: string[]) => {
    output.out = '';
    output.err = '';
    const code = await runModerationCli(argv, deps);
    return { code, out: output.out, err: output.err };
  };
  return { fake, run };
}

describe('parseModerationArgs', () => {
  it('parses every command with its defaults', () => {
    const cases: [string[], unknown][] = [
      [['reports', 'list'], { kind: 'reports_list', status: 'new', limit: 20, json: false }],
      [
        ['reports', 'list', '--status', 'all', '--limit', '5', '--json'],
        { kind: 'reports_list', status: 'all', limit: 5, json: true },
      ],
      [
        ['reports', 'show', 'ABCDEF12'],
        { kind: 'reports_show', reference: 'abcdef12', json: false },
      ],
      [
        ['reports', 'resolve', 'abcdef12', 'dismissed', '--note', '  Bez důkazu  '],
        { kind: 'reports_resolve', reference: 'abcdef12', status: 'dismissed', note: 'Bez důkazu' },
      ],
      [
        ['mute', 'Zlobivec', '--minutes', '30'],
        {
          kind: 'mute',
          target: { kind: 'character', name: 'Zlobivec' },
          minutes: 30,
          reason: null,
        },
      ],
      [
        ['mute', 'Zlobivec', '--permanent'],
        {
          kind: 'mute',
          target: { kind: 'character', name: 'Zlobivec' },
          minutes: null,
          reason: null,
        },
      ],
      [
        ['ban', `email:${EMAIL.toUpperCase()}`, '--permanent', '--reason', 'Podvody'],
        { kind: 'ban', target: { kind: 'email', email: EMAIL }, days: null, reason: 'Podvody' },
      ],
      [
        ['ban', 'Zlobivec', '--days', '7'],
        { kind: 'ban', target: { kind: 'character', name: 'Zlobivec' }, days: 7, reason: null },
      ],
      [
        ['unban', 'account:AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE'],
        {
          kind: 'unban',
          target: { kind: 'account', accountId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee' },
        },
      ],
      [
        ['unmute', 'Žluťoučký'],
        { kind: 'unmute', target: { kind: 'character', name: 'Žluťoučký' } },
      ],
      [
        ['role', 'Strážce', 'gm'],
        { kind: 'role', target: { kind: 'character', name: 'Strážce' }, role: 'gm' },
      ],
      [
        ['sanctions', 'Zlobivec', '--json'],
        { kind: 'sanctions', target: { kind: 'character', name: 'Zlobivec' }, json: true },
      ],
      [['audit'], { kind: 'audit', limit: 50, target: null, json: false }],
      [
        ['audit', '--target', 'Zlobivec', '--limit', '3'],
        { kind: 'audit', limit: 3, target: { kind: 'character', name: 'Zlobivec' }, json: false },
      ],
      [['help'], { kind: 'help' }],
      [['--help'], { kind: 'help' }],
    ];
    for (const [argv, command] of cases) {
      const parsed = parseModerationArgs(argv);
      expect(parsed, argv.join(' ')).toEqual({ ok: true, command, actorLabel: 'cli' });
    }
  });

  it('--operator becomes the audit label; junk operators are refused', () => {
    expect(parseModerationArgs(['audit', '--operator', 'night-shift_1'])).toMatchObject({
      ok: true,
      actorLabel: 'cli:night-shift_1',
    });
    for (const operator of ['', 'a b', 'x'.repeat(33), 'evil\u001b[31m', 'ops@ronnage.test']) {
      expect(parseModerationArgs(['audit', '--operator', operator]).ok, operator).toBe(false);
    }
  });

  it('usage errors', () => {
    const bad: string[][] = [
      [],
      ['nope'],
      ['reports'],
      ['reports', 'purge'],
      ['reports', 'list', 'extra'],
      ['reports', 'list', '--status', 'seen'],
      ['reports', 'list', '--limit', '0'],
      ['reports', 'list', '--limit', '501'],
      ['reports', 'list', '--minutes', '5'],
      ['reports', 'show'],
      ['reports', 'show', 'abc'],
      ['reports', 'show', '%%%%%%%%'],
      ['reports', 'resolve', 'abcdef12'],
      ['reports', 'resolve', 'abcdef12', 'new'],
      ['reports', 'resolve', 'abcdef12', 'actioned', '--note', 'a\u0007b'],
      ['reports', 'resolve', 'abcdef12', 'actioned', '--note', 'x'.repeat(201)],
      ['mute', 'Zlobivec'],
      ['mute', 'Zlobivec', '--minutes', '0'],
      ['mute', 'Zlobivec', '--minutes', '525601'],
      ['mute', 'Zlobivec', '--minutes', '1.5'],
      ['mute', '--minutes', '5'],
      ['mute', 'Zlo bivec', '--minutes', '5'],
      ['mute', 'Hráč1', '--minutes', '5'],
      ['mute', 'A', 'B', '--minutes', '5'],
      ['mute', 'Zlobivec', '--minutes', '5', '--days', '1'],
      ['mute', 'Zlobivec', '--minutes', '5', '--permanent'],
      ['ban', 'Zlobivec'],
      ['ban', 'Zlobivec', '--days', '3', '--permanent'],
      ['ban', 'Zlobivec', '--days', '3651'],
      ['ban', 'email:bez-zavinace', '--permanent'],
      ['ban', 'account:123', '--permanent'],
      ['unban'],
      ['role', 'Zlobivec'],
      ['role', 'Zlobivec', 'root'],
      ['sanctions', 'Zlobivec', '--limit', '2'],
      ['audit', 'Zlobivec'],
      ['audit', '--target', 'email:'],
      ['mute', 'Zlobivec', '--minutes', '5', '--unknown'],
    ];
    for (const argv of bad) {
      expect(parseModerationArgs(argv).ok, argv.join(' ')).toBe(false);
    }
  });

  it('target and text helpers never echo an e-mail address', () => {
    expect(parseTarget(' email:Hrac@Ronnage.Test ')).toEqual({
      kind: 'email',
      email: 'hrac@ronnage.test',
    });
    const message = parseTarget('email:tajna adresa@ronnage.test');
    expect(typeof message).toBe('string');
    expect(message).not.toContain('tajna');
    expect(parseOperatorText('   ', 'reason')).toBeNull();
    expect(parseOperatorText(undefined, 'reason')).toBeNull();
    expect(parseOperatorText('Cafe\u0301', 'reason')).toBe('Café');
    expect(parseOperatorText('a\u202eb', 'reason')).toBeInstanceOf(Error);
  });
});

describe('runModerationCli', () => {
  it('usage errors print the usage on stderr and exit 2; help prints it on stdout', async () => {
    const { run } = setup();
    const bad = await run('mute', 'Zlobivec');
    expect(bad.code).toBe(EXIT_USAGE);
    expect(bad.err).toContain('moderation: mute needs exactly one of --minutes <n> or --permanent');
    expect(bad.err).toContain(MODERATION_USAGE);
    expect(bad.out).toBe('');
    const help = await run('help');
    expect(help).toEqual({ code: EXIT_OK, out: MODERATION_USAGE, err: '' });
  });

  it('mute: sanction until now + minutes, cli audit row with the operator, live note', async () => {
    const { fake, run } = setup();
    const player = fake.addPlayer('Zlobivec');
    const result = await run(
      'mute',
      'zlobivec',
      '--minutes',
      '90',
      '--reason',
      'Spam',
      '--operator',
      'ops',
    );
    expect(result.code, result.err).toBe(EXIT_OK);
    expect(result.out).toMatch(
      /^Muted Zlobivec \(account:[0-9a-f]{8}\) until 2026-12-21T11:00Z \(sanction [0-9a-f]{8}\); connected players notice it within MODERATION_POLL_INTERVAL_S\.\n$/,
    );
    expect(fake.sanctions).toEqual([
      expect.objectContaining({
        accountId: player.id,
        kind: 'mute',
        reason: 'Spam',
        expiresAt: new Date(NOW_MS + 90 * MINUTE_MS),
        createdByAccountId: null,
        createdByLabel: 'cli:ops',
      }),
    ]);
    expect(fake.audit).toEqual([
      expect.objectContaining({
        source: 'cli',
        actorAccountId: null,
        actorLabel: 'cli:ops',
        actorRole: null,
        command: 'mute',
        targetAccountId: player.id,
        targetLabel: 'Zlobivec',
        params: { minutes: 90, reason: 'Spam' },
        result: 'ok',
        applied: true,
      }),
    ]);
  });

  it('mute --permanent: sanction without expiry, audit param permanent', async () => {
    const { fake, run } = setup();
    const player = fake.addPlayer('Zlobivec');
    const result = await run('mute', 'Zlobivec', '--permanent');
    expect(result.code, result.err).toBe(EXIT_OK);
    expect(result.out).toMatch(/^Muted Zlobivec \(account:[0-9a-f]{8}\) permanently \(sanction /);
    expect(fake.sanctions).toEqual([
      expect.objectContaining({ accountId: player.id, kind: 'mute', expiresAt: null }),
    ]);
    expect(fake.audit).toEqual([
      expect.objectContaining({ command: 'mute', params: { permanent: true } }),
    ]);
    const status = await run('sanctions', 'Zlobivec');
    expect(status.out).toMatch(/muted\s+permanent/);
  });

  it('unmute: revokes, or says "not muted" without an audit row', async () => {
    const { fake, run } = setup();
    fake.addPlayer('Zlobivec');
    const idle = await run('unmute', 'Zlobivec');
    expect(idle.code).toBe(EXIT_OK);
    expect(idle.out).toContain('is not muted');
    expect(fake.audit).toEqual([]);
    await run('mute', 'Zlobivec', '--minutes', '5');
    const done = await run('unmute', 'Zlobivec');
    expect(done.code).toBe(EXIT_OK);
    expect(done.out).toContain('1 mute(s) revoked');
    expect(fake.audit.map((a) => a.command)).toEqual(['mute', 'unmute']);
    expect(fake.audit[1]).toMatchObject({ params: {}, actorLabel: 'cli' });
  });

  it('ban by e-mail: days or permanent, sessions revoked, output never shows the e-mail', async () => {
    const { fake, run } = setup();
    const player = fake.addPlayer('Zlobivec', EMAIL);
    const timed = await run('ban', `email:${EMAIL}`, '--days', '7', '--reason', 'Podvody');
    expect(timed.code, timed.err).toBe(EXIT_OK);
    expect(timed.out).toContain(`Banned account:${player.id.slice(0, 8)} until 2026-12-28T09:30Z`);
    expect(timed.out).toContain('every session revoked');
    expect(player.bannedUntil).toEqual(new Date(NOW_MS + 7 * DAY_MS));
    expect(player.sessionsRevoked).toBe(true);
    const permanent = await run('ban', 'Zlobivec', '--permanent');
    expect(permanent.out).toContain('Banned Zlobivec');
    expect(permanent.out).toContain('permanently');
    expect(player.bannedUntil).toEqual(PERMANENT_BAN_UNTIL);
    expect(fake.audit.map((a) => [a.command, a.params])).toEqual([
      ['ban', { days: 7, reason: 'Podvody' }],
      ['ban', { permanent: true }],
    ]);
    const shown = await run('sanctions', `email:${EMAIL}`);
    const json = await run('sanctions', `email:${EMAIL}`, '--json');
    const audit = await run('audit', '--json');
    for (const output of [timed, permanent, shown, json, audit]) {
      expect(output.out + output.err).not.toContain(EMAIL);
      expect(output.out + output.err).not.toContain('tajna');
    }
    expect(shown.out).toContain('banned   permanent');
    const parsed = JSON.parse(json.out) as {
      target: { label: string };
      status: { bannedUntil: string };
      sanctions: { kind: string }[];
    };
    expect(parsed.target.label).toBe(`account:${player.id.slice(0, 8)}`);
    expect(parsed.status.bannedUntil).toBe(PERMANENT_BAN_UNTIL.toISOString());
    expect(parsed.sanctions.map((s) => s.kind)).toEqual(['ban', 'ban']);
  });

  it('unban: revokes and clears, or says "not banned"', async () => {
    const { fake, run } = setup();
    const player = fake.addPlayer('Zlobivec');
    expect((await run('unban', 'Zlobivec')).out).toContain('is not banned');
    await run('ban', 'Zlobivec', '--days', '1');
    const done = await run('unban', 'Zlobivec', '--operator', 'ops');
    expect(done.code).toBe(EXIT_OK);
    expect(done.out).toContain('1 ban(s) revoked');
    expect(player.bannedUntil).toBeNull();
    expect(fake.sanctions[0]).toMatchObject({ revokedByLabel: 'cli:ops' });
    expect(fake.audit.map((a) => a.command)).toEqual(['ban', 'unban']);
  });

  it('role: change with audit, "already" without one, unknown target exit 1', async () => {
    const { fake, run } = setup();
    const player = fake.addPlayer('Strážce');
    const granted = await run('role', 'strážce', 'gm');
    expect(granted.code).toBe(EXIT_OK);
    expect(granted.out).toContain('role player -> gm');
    expect(player.role).toBe('gm');
    expect(fake.audit[0]).toMatchObject({
      command: 'role',
      params: { role: 'gm', previous: 'player' },
    });
    expect((await run('role', 'Strážce', 'gm')).out).toContain('already has role gm');
    expect(fake.audit).toHaveLength(1);
    const missing = await run('role', 'Nikdo', 'admin');
    expect(missing).toEqual({
      code: EXIT_ERROR,
      out: '',
      err: 'No account matches character "Nikdo".\n',
    });
    const byEmail = await run('role', `email:${EMAIL}`, 'admin');
    expect(byEmail.err).toBe('No account matches the given e-mail address.\n');
  });

  it('role: never for a bot of the server (M4.19)', async () => {
    const { fake, run } = setup();
    const bot = fake.addPlayer('Brodyslav');
    bot.bot = true;
    const refused = await run('role', 'Brodyslav', 'admin');
    expect(refused).toMatchObject({ code: EXIT_ERROR, out: '' });
    expect(refused.err).toContain('is a bot of the server');
    expect(bot.role).toBe('player');
    expect(fake.audit).toEqual([]);
  });

  it('role: never for a guest (G1)', async () => {
    const { fake, run } = setup();
    const guest = fake.addPlayer('HostTichýRys');
    guest.guest = true;
    const refused = await run('role', 'HostTichýRys', 'gm');
    expect(refused).toMatchObject({ code: EXIT_ERROR, out: '' });
    expect(refused.err).toContain('plays as a guest');
    expect([guest.role, fake.audit]).toEqual(['player', []]);
  });

  it('sanctions: status and history table, newest first', async () => {
    const { fake, run } = setup();
    const player = fake.addPlayer('Zlobivec');
    // An older sanction issued in game: its GM label and reason are player-controlled text.
    fake.sanctions.push({
      id: randomUUID(),
      accountId: player.id,
      kind: 'mute',
      reason: 'Spam \u001b[31mčervený\u001b[0m',
      createdAt: new Date(NOW_MS - DAY_MS),
      expiresAt: new Date(NOW_MS - DAY_MS + MINUTE_MS),
      createdByAccountId: randomUUID(),
      createdByLabel: 'gm:Strá\u001b[2Jžce',
      revokedAt: null,
      revokedByLabel: null,
      version: 1,
    });
    await run('mute', 'Zlobivec', '--minutes', '5', '--reason', 'Spam červený');
    await run('unmute', 'Zlobivec');
    await run('mute', 'Zlobivec', '--minutes', '60');
    const result = await run('sanctions', 'Zlobivec');
    expect(result.code).toBe(EXIT_OK);
    expect(result.out).not.toContain('\u001b');
    const lines = result.out.split('\n');
    expect(lines[0]).toBe('target   Zlobivec');
    expect(result.out).toContain('role     player');
    expect(result.out).toContain('muted    2026-12-21T10:30Z');
    const header = lines.findIndex((line) => line.startsWith('ID'));
    expect(lines[header]).toMatch(/^ID\s+KIND\s+CREATED\s+EXPIRES\s+STATE\s+BY\s+REASON$/);
    expect(lines[header + 1]).toMatch(
      /mute\s+2026-12-21T09:30Z\s+2026-12-21T10:30Z\s+active\s+cli/,
    );
    expect(lines[header + 2]).toMatch(/revoked 2026-12-21T09:30Z\s+cli\s+Spam červený$/);
    expect(lines[header + 3]).toMatch(/expired\s+gm:Strá\uFFFD\[2Jžce\s+Spam \uFFFD\[31mčervený/);
  });

  it('audit: table, target filter and limit', async () => {
    const { fake, run } = setup();
    const a = fake.addPlayer('Alfa');
    fake.addPlayer('Beta');
    await run('mute', 'Alfa', '--minutes', '5');
    await run('mute', 'Beta', '--minutes', '5');
    await run('role', 'Alfa', 'gm');
    const all = await run('audit');
    expect(all.out.split('\n')[0]).toMatch(
      /^ID\s+CREATED\s+SOURCE\s+ACTOR\s+ROLE\s+COMMAND\s+TARGET\s+RESULT\s+APPLIED\s+PARAMS$/,
    );
    expect(all.out.split('\n')[1]).toMatch(
      /^3\s+2026-12-21T09:30Z\s+cli\s+cli\s+-\s+role\s+Alfa\s+ok\s+yes\s+\{"role":"gm","previous":"player"\}$/,
    );
    const filtered = await run('audit', '--target', 'Alfa', '--json', '--limit', '1');
    const parsed = JSON.parse(filtered.out) as {
      entries: { targetAccountId: string; command: string }[];
    };
    expect(parsed.entries).toEqual([
      expect.objectContaining({ targetAccountId: a.id, command: 'role' }),
    ]);
    const none = await run('audit', '--target', 'Nikdo');
    expect(none.code).toBe(EXIT_ERROR);
    const empty = setup();
    expect((await empty.run('audit')).out).toBe('No audit entries.\n');
  });

  it('reports list/show: newest first, terminal-safe, context lines', async () => {
    const { fake, run } = setup();
    const reporter = fake.addPlayer('Hlasatel');
    const target = fake.addPlayer('Zlobivec');
    const older = fake.addReport(
      playerReportInput(reporter.id, target.id, { note: 'Starší' }),
      new Date(NOW_MS - DAY_MS),
    );
    const newer = fake.addReport(
      playerReportInput(reporter.id, target.id, {
        note: `Nadávky\u001b[2J a ${'dlouhý text '.repeat(10)}`,
        category: 'harassment',
      }),
      new Date(NOW_MS - MINUTE_MS),
    );
    const listed = await run('reports', 'list');
    expect(listed.code).toBe(EXIT_OK);
    const lines = listed.out.trimEnd().split('\n');
    expect(lines[0]).toMatch(/^REF\s+CREATED\s+STATUS\s+CATEGORY\s+TARGET\s+REPORTER\s+NOTE$/);
    expect(lines[1]).toMatch(
      new RegExp(
        `^${newer.id.slice(0, 8)}\\s+2026-12-21T09:29Z\\s+new\\s+harassment\\s+Zlobivec\\s+account:${reporter.id.slice(0, 8)}\\s+Nadávky`,
      ),
    );
    expect(lines[1]).toMatch(/…$/);
    expect(lines[2]?.startsWith(older.id.slice(0, 8))).toBe(true);
    expect(listed.out).not.toContain('\u001b');

    const json = await run('reports', 'list', '--json', '--limit', '1');
    expect(
      (JSON.parse(json.out) as { reports: { id: string }[] }).reports.map((r) => r.id),
    ).toEqual([newer.id]);

    const shown = await run('reports', 'show', newer.id.slice(0, 8));
    expect(shown.code).toBe(EXIT_OK);
    expect(shown.out).toContain(`id                  ${newer.id}`);
    expect(shown.out).toContain(`target account      ${target.id}`);
    expect(shown.out).toContain('chat context (2, oldest first):');
    expect(shown.out).toContain('[say] Zlobivec: Kupte zlato!');
    expect(shown.out).toContain('[whisper] Zlobivec -> Hlasatel: Ahoj „příteli“');
    expect(shown.out).not.toContain('\u001b');

    expect((await run('reports', 'list', '--status', 'actioned')).out).toBe(
      'No player reports (status actioned).\n',
    );
    const missing = await run('reports', 'show', 'ffffffff');
    expect(missing).toEqual({
      code: EXIT_ERROR,
      out: '',
      err: 'No player report matches ffffffff.\n',
    });
  });

  it('reports show: an ambiguous reference is an error', async () => {
    const { fake, run } = setup();
    const reporter = fake.addPlayer('Hlasatel');
    const input = playerReportInput(reporter.id, reporter.id);
    fake.addReport(input, new Date(NOW_MS), 'abcdef12-0000-4000-8000-000000000001');
    fake.addReport(input, new Date(NOW_MS), 'abcdef12-1111-4000-8000-000000000002');
    const result = await run('reports', 'show', 'abcdef12');
    expect(result.code).toBe(EXIT_ERROR);
    expect(result.err).toContain('is ambiguous');
  });

  it('reports resolve: version-guarded update plus an audit row; already / conflict', async () => {
    const { fake, run } = setup();
    const reporter = fake.addPlayer('Hlasatel');
    const target = fake.addPlayer('Zlobivec');
    const report = fake.addReport(playerReportInput(reporter.id, target.id), new Date(NOW_MS));
    const ref = report.id.slice(0, 8);
    const done = await run(
      'reports',
      'resolve',
      ref,
      'actioned',
      '--note',
      'Umlčeno',
      '--operator',
      'ops',
    );
    expect(done).toEqual({
      code: EXIT_OK,
      out: `Player report ${ref}: new -> actioned.\n`,
      err: '',
    });
    expect(fake.reports[0]).toMatchObject({
      status: 'actioned',
      resolutionNote: 'Umlčeno',
      resolvedBy: 'cli:ops',
      version: 2,
    });
    expect(fake.audit).toEqual([
      expect.objectContaining({
        command: 'reports_resolve',
        actorLabel: 'cli:ops',
        targetAccountId: target.id,
        targetLabel: 'Zlobivec',
        params: { report: report.id, from: 'new', to: 'actioned', note: 'Umlčeno' },
      }),
    ]);
    expect((await run('reports', 'resolve', ref, 'actioned')).out).toContain('already actioned');

    // Someone else changed the row between the lookup and the update.
    const original = fake.repo.findReportsByReference.bind(fake.repo);
    fake.repo.findReportsByReference = async (reference) =>
      (await original(reference)).map((r) => ({ ...r, version: 1 }));
    const conflict = await run('reports', 'resolve', ref, 'dismissed');
    expect(conflict.code).toBe(EXIT_ERROR);
    expect(conflict.err).toContain('changed meanwhile');
    expect(fake.audit).toHaveLength(1);
  });

  it('a database error prints a safe message (no query parameters) and exits 1', async () => {
    const { fake, run } = setup();
    fake.addPlayer('Zlobivec', EMAIL);
    fake.failNextCall(
      Object.assign(new Error(`Failed query: select … params: ${EMAIL}`), {
        name: 'DrizzleQueryError',
        query: 'select "id" from "account" where lower("email") = $1',
        params: [EMAIL],
        cause: Object.assign(new Error('connection terminated'), { code: '57P01' }),
      }),
    );
    const result = await run('sanctions', `email:${EMAIL}`);
    expect(result).toEqual({
      code: EXIT_ERROR,
      out: '',
      err: 'error: database error 57P01: connection terminated\n',
    });
    fake.failNextCall(new Error('plain \u001b[31mfailure'));
    expect((await run('audit')).err).toBe('error: plain \uFFFD[31mfailure\n');
    expect(safeErrorMessage('text')).toBe('text');
  });
});
