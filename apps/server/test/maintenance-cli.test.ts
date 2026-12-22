/**
 * P1.2 (docs/milestones/P1.2.md §4.4, §13.1): the maintenance CLI on the memory repository with a
 * fixed clock and time zone: duration parsing and bounds, every command's output (text and JSON),
 * exit codes, operator labels, terminal-safe output and database errors without parameters.
 */
import { MAINTENANCE_LIMITS } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_HISTORY_LIMIT,
  EXIT_ERROR,
  EXIT_OK,
  EXIT_USAGE,
  formatDuration,
  localTime,
  MAINTENANCE_USAGE,
  parseDuration,
  parseMaintenanceArgs,
  runMaintenanceCli,
} from '../src/cli/maintenance-command';
import {
  createMemoryMaintenanceRepository,
  type MemoryMaintenanceRepository,
} from '../src/persistence/memory-maintenance';
import { TEST_EPOCH_MS } from './support-http';

const ID = '1234abcd-0000-4000-8000-000000000001';
const MINUTE_MS = 60_000;

function cli(
  repository: MemoryMaintenanceRepository = createMemoryMaintenanceRepository({
    generateId: () => ID,
  }),
) {
  let nowMs = TEST_EPOCH_MS;
  const out: string[] = [];
  const err: string[] = [];
  const deps = {
    repository,
    now: () => nowMs,
    out: (text: string) => void out.push(text),
    err: (text: string) => void err.push(text),
    timeZone: 'Europe/Prague',
  };
  return {
    repository,
    advance(ms: number) {
      nowMs += ms;
    },
    async run(...argv: string[]) {
      out.length = 0;
      err.length = 0;
      const code = await runMaintenanceCli(argv, deps);
      return { code, out: out.join(''), err: err.join('') };
    },
  };
}

describe('parseDuration', () => {
  it('accepts h/m/s in order, each at most once, and plain seconds', () => {
    expect(parseDuration('45s')).toBe(45);
    expect(parseDuration('10m')).toBe(600);
    expect(parseDuration('2h')).toBe(7200);
    expect(parseDuration('1h30m')).toBe(5400);
    expect(parseDuration('1h0m5s')).toBe(3605);
    expect(parseDuration('90')).toBe(90);
    expect(parseDuration(' 10M ')).toBe(600);
  });

  it('rejects malformed, zero and negative durations', () => {
    for (const text of ['', '0', '0s', '-5', '10x', 'm', '30m1h', '1h1h', '1.5h', '10 m', 'abc']) {
      expect(parseDuration(text), text).toBeNull();
    }
  });

  it('formatDuration leaves zero parts out', () => {
    expect(formatDuration(0)).toBe('0s');
    expect(formatDuration(45)).toBe('45s');
    expect(formatDuration(600)).toBe('10m');
    expect(formatDuration(5400)).toBe('1h 30m');
    expect(formatDuration(3605)).toBe('1h 5s');
  });

  it('localTime formats in the given zone', () => {
    expect(localTime(new Date(TEST_EPOCH_MS), 'Europe/Prague')).toBe('2026-12-20 13:00:00 CET');
    expect(localTime(new Date(TEST_EPOCH_MS), 'UTC')).toBe('2026-12-20 12:00:00 UTC');
  });
});

describe('parseMaintenanceArgs', () => {
  it('parses every command with defaults', () => {
    expect(parseMaintenanceArgs(['announce', '--in', '10m'])).toEqual({
      ok: true,
      command: { kind: 'announce', inS: 600, reason: null, operator: 'cli', json: false },
    });
    expect(
      parseMaintenanceArgs([
        'announce',
        '--in',
        '1h',
        '--reason',
        'fix',
        '--operator',
        'anna',
        '--json',
      ]),
    ).toEqual({
      ok: true,
      command: { kind: 'announce', inS: 3600, reason: 'fix', operator: 'cli:anna', json: true },
    });
    expect(parseMaintenanceArgs(['cancel', '--operator', 'bob'])).toEqual({
      ok: true,
      command: { kind: 'cancel', operator: 'cli:bob', json: false },
    });
    expect(parseMaintenanceArgs(['status', '--json'])).toEqual({
      ok: true,
      command: { kind: 'status', json: true },
    });
    expect(parseMaintenanceArgs(['history'])).toEqual({
      ok: true,
      command: { kind: 'history', limit: DEFAULT_HISTORY_LIMIT, json: false },
    });
    expect(parseMaintenanceArgs(['history', '--limit', '100'])).toMatchObject({
      ok: true,
      command: { limit: 100 },
    });
    expect(parseMaintenanceArgs(['--help'])).toEqual({ ok: true, command: { kind: 'help' } });
    expect(parseMaintenanceArgs(['help'])).toEqual({ ok: true, command: { kind: 'help' } });
  });

  it('enforces the lead time bounds and the reason list', () => {
    const min = `${MAINTENANCE_LIMITS.minLeadS}s`;
    expect(parseMaintenanceArgs(['announce', '--in', min])).toMatchObject({ ok: true });
    expect(parseMaintenanceArgs(['announce', '--in', '24h'])).toMatchObject({ ok: true });
    for (const value of ['9s', '24h1s', '25h', 'soon']) {
      expect(parseMaintenanceArgs(['announce', '--in', value]), value).toMatchObject({ ok: false });
    }
    expect(parseMaintenanceArgs(['announce'])).toMatchObject({ ok: false });
    expect(parseMaintenanceArgs(['announce', '--in', '10m', '--reason', 'party'])).toMatchObject({
      ok: false,
      error: expect.stringContaining('update, fix, database, hardware') as unknown,
    });
  });

  it('refuses unknown commands and options, extra arguments, bad limits and operators', () => {
    for (const argv of [
      [],
      ['reboot'],
      ['status', '--in', '10m'],
      ['cancel', '--reason', 'fix'],
      ['history', '--limit', '0'],
      ['history', '--limit', '101'],
      ['status', 'now'],
      ['status', '--verbose'],
      ['cancel', '--operator', 'anna smith'],
      ['cancel', '--operator', 'x'.repeat(33)],
      ['announce', '--in'],
    ]) {
      expect(parseMaintenanceArgs(argv), argv.join(' ')).toMatchObject({ ok: false });
    }
  });

  it('accepts --operator on read-only commands (global option)', () => {
    expect(parseMaintenanceArgs(['status', '--operator', 'anna'])).toMatchObject({ ok: true });
  });
});

describe('maintenance CLI commands', () => {
  it('announce prints the id, UTC and local time, lead time, reason and the poll hint', async () => {
    const env = cli();
    const result = await env.run(
      'announce',
      '--in',
      '10m',
      '--reason',
      'update',
      '--operator',
      'anna',
    );
    expect(result).toEqual({
      code: EXIT_OK,
      out:
        'announced 1234abcd: shutdown at 2026-12-20T12:10:00Z (2026-12-20 13:10:00 CET, in 10m), reason update\n' +
        'The server picks it up within MAINTENANCE_POLL_INTERVAL_S (default 5 s).\n',
      err: '',
    });
    expect(env.repository.all()).toEqual([
      {
        id: ID,
        shutdownAt: new Date(TEST_EPOCH_MS + 10 * MINUTE_MS),
        reason: 'update',
        announcedAt: new Date(TEST_EPOCH_MS),
        announcedBy: 'cli:anna',
        cancelledAt: null,
        cancelledBy: null,
        completedAt: null,
      },
    ]);
  });

  it('announce rounds the shutdown time to whole seconds', async () => {
    const env = cli();
    env.advance(750);
    await env.run('announce', '--in', '45s');
    expect(env.repository.all()[0]?.shutdownAt.getTime()).toBe(TEST_EPOCH_MS + 45_000);
  });

  it('announce --json prints the record', async () => {
    const env = cli();
    const result = await env.run('announce', '--in', '90', '--json');
    expect(result.code).toBe(EXIT_OK);
    expect(JSON.parse(result.out)).toEqual({
      id: ID,
      shutdownAt: '2026-12-20T12:01:30.000Z',
      reason: null,
      announcedAt: '2026-12-20T12:00:00.000Z',
      announcedBy: 'cli',
      cancelledAt: null,
      cancelledBy: null,
      completedAt: null,
      status: 'open',
    });
  });

  it('a second announce fails with exit 1 and names the open window', async () => {
    const env = cli();
    await env.run('announce', '--in', '10m');
    const result = await env.run('announce', '--in', '5m');
    expect(result).toEqual({
      code: EXIT_ERROR,
      out: '',
      err: 'error: a maintenance window is already open (1234abcd, shutdown at 2026-12-20T12:10:00Z); cancel it first\n',
    });
    expect(env.repository.all()).toHaveLength(1);
  });

  it('status shows the time left, then "closed since" after the shutdown time', async () => {
    const env = cli();
    expect(await env.run('status')).toEqual({
      code: EXIT_OK,
      out: 'no open maintenance window\n',
      err: '',
    });
    expect((await env.run('status', '--json')).out).toBe('null\n');
    await env.run('announce', '--in', '10m', '--reason', 'database', '--operator', 'anna');
    env.advance(2 * MINUTE_MS + 2500);
    expect((await env.run('status')).out).toBe(
      'open 1234abcd: shutdown at 2026-12-20T12:10:00Z (2026-12-20 13:10:00 CET), in 7m 58s, ' +
        'reason database, announced by cli:anna at 2026-12-20T12:00:00Z\n',
    );
    const json = JSON.parse((await env.run('status', '--json')).out) as Record<string, unknown>;
    expect(json).toMatchObject({ id: ID, status: 'open', remainingMs: 477_500, closed: false });
    env.advance(8 * MINUTE_MS);
    expect((await env.run('status')).out).toContain('closed since 2026-12-20T12:10:00Z');
    expect(JSON.parse((await env.run('status', '--json')).out)).toMatchObject({
      remainingMs: 0,
      closed: true,
    });
  });

  it('cancel closes the window; nothing open is exit 1', async () => {
    const env = cli();
    expect(await env.run('cancel')).toEqual({
      code: EXIT_ERROR,
      out: '',
      err: 'error: no open maintenance window\n',
    });
    await env.run('announce', '--in', '10m');
    env.advance(MINUTE_MS);
    expect(await env.run('cancel', '--operator', 'bob')).toEqual({
      code: EXIT_OK,
      out: 'cancelled 1234abcd (shutdown was at 2026-12-20T12:10:00Z)\n',
      err: '',
    });
    expect(env.repository.all()[0]).toMatchObject({
      cancelledAt: new Date(TEST_EPOCH_MS + MINUTE_MS),
      cancelledBy: 'cli:bob',
    });
    await env.run('announce', '--in', '10m');
    expect(JSON.parse((await env.run('cancel', '--json')).out)).toMatchObject({
      status: 'cancelled',
      cancelledBy: 'cli',
    });
  });

  it('history lists windows newest first with their status', async () => {
    let next = 0;
    const env = cli(
      createMemoryMaintenanceRepository({
        generateId: () => `${String(++next).padStart(8, '0')}-0000-4000-8000-000000000000`,
      }),
    );
    expect((await env.run('history')).out).toBe('no maintenance windows\n');
    await env.run('announce', '--in', '1m');
    env.advance(30_000);
    await env.run('cancel', '--operator', 'bob');
    env.advance(30_000);
    await env.run('announce', '--in', '15s', '--reason', 'fix');
    env.advance(20_000);
    await env.repository.completeDue(new Date(TEST_EPOCH_MS + 80_000));
    await env.run('announce', '--in', '1h');
    const result = await env.run('history');
    expect(result.code).toBe(EXIT_OK);
    expect(result.out.split('\n')).toEqual([
      'ID        STATUS     SHUTDOWN_AT           REASON  ANNOUNCED_BY  ENDED_AT',
      '00000003  open       2026-12-20T13:01:20Z  -       cli           -',
      '00000002  completed  2026-12-20T12:01:15Z  fix     cli           2026-12-20T12:01:20Z',
      '00000001  cancelled  2026-12-20T12:01:00Z  -       cli           2026-12-20T12:00:30Z (cli:bob)',
      '',
    ]);
    const limited = JSON.parse(
      (await env.run('history', '--limit', '1', '--json')).out,
    ) as unknown[];
    expect(limited).toHaveLength(1);
    expect(limited[0]).toMatchObject({ id: '00000003-0000-4000-8000-000000000000' });
  });

  it('prints database labels terminal-safe', async () => {
    const repository = createMemoryMaintenanceRepository({ generateId: () => ID });
    await repository.announce(
      {
        shutdownAt: new Date(TEST_EPOCH_MS + MINUTE_MS),
        reason: null,
        announcedBy: 'cli:\u001b[31mevil\u202e',
      },
      new Date(TEST_EPOCH_MS),
    );
    const env = cli(repository);
    const status = await env.run('status');
    const history = await env.run('history');
    for (const text of [status.out, history.out]) {
      expect(text).not.toContain('\u001b');
      expect(text).not.toContain('\u202e');
      expect(text).toContain('cli:\uFFFD[31mevil\uFFFD');
    }
  });

  it('database errors are exit 1 without query parameters', async () => {
    const env = cli();
    // Shaped like drizzle's DrizzleQueryError: query and params also inside the message.
    const failure = Object.assign(new Error('Failed query: select … params: cli:anna'), {
      query: 'select …',
      params: ['cli:anna'],
      cause: Object.assign(new Error('connection refused'), { code: 'ECONNREFUSED' }),
    });
    env.repository.failNext(failure);
    const result = await env.run('status');
    expect(result.code).toBe(EXIT_ERROR);
    expect(result.err).toBe('error: database error ECONNREFUSED: connection refused\n');
  });

  it('usage errors print the usage and exit 2; help prints it with exit 0', async () => {
    const env = cli();
    const bad = await env.run('announce', '--in', '5s');
    expect(bad.code).toBe(EXIT_USAGE);
    expect(bad.err).toContain('maintenance: --in must be between 10s and 24h');
    expect(bad.err).toContain(MAINTENANCE_USAGE);
    expect(await env.run('help')).toEqual({ code: EXIT_OK, out: MAINTENANCE_USAGE, err: '' });
  });
});
