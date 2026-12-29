/**
 * P1 (ADR 0019, docs/milestones/P1.md §4.5): the bug report operator CLI – argument parsing,
 * output formatting and commands on a memory repository, exit codes, terminal-safe output, and
 * the real entry point for usage errors (no database needed). The end-to-end run against
 * PostgreSQL is in bug-report.db.test.ts.
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { BugReportRecord, BugReportRepository } from '../src/bug-reports';
import {
  DEFAULT_LIST_LIMIT,
  EXIT_ERROR,
  EXIT_OK,
  EXIT_USAGE,
  formatList,
  formatReport,
  isoMinute,
  parseReportsArgs,
  preview,
  REPORTS_USAGE,
  retentionDaysFromEnv,
  runReportsCli,
  terminalSafe,
  terminalSafeJson,
  type ReportsCliDeps,
} from '../src/cli/reports-command';
import {
  createMemoryBugReportRepository,
  type MemoryBugReportRepository,
} from '../src/persistence/memory-bug-reports';
import { REPORT_VIEW, ambiguousIds, reportInput } from './bug-report-cases';
import { TEST_EPOCH_MS } from './support-http';

const ACCOUNT = '11111111-2222-4333-8444-555555555555';
const DAY_MS = 24 * 3600 * 1000;
const SERVER_DIR = fileURLToPath(new URL('..', import.meta.url));

interface Cli {
  readonly repo: MemoryBugReportRepository;
  readonly nextIds: string[];
  run(...argv: string[]): Promise<{ code: number; out: string; err: string }>;
}

function cli(options: { retentionDays?: number; repo?: BugReportRepository } = {}): Cli {
  const nextIds: string[] = [];
  const repo = createMemoryBugReportRepository({
    generateId: () => nextIds.shift() ?? crypto.randomUUID(),
  });
  return {
    repo,
    nextIds,
    async run(...argv) {
      let out = '';
      let err = '';
      const deps: ReportsCliDeps = {
        reports: options.repo ?? repo,
        createdAtRange: () => {
          const times = repo.all().map((r) => r.createdAt.getTime());
          return Promise.resolve({
            oldest: times.length ? new Date(Math.min(...times)) : null,
            newest: times.length ? new Date(Math.max(...times)) : null,
          });
        },
        now: () => TEST_EPOCH_MS,
        ...(options.retentionDays !== undefined ? { retentionDays: options.retentionDays } : {}),
        out: (text) => {
          out += text;
        },
        err: (text) => {
          err += text;
        },
      };
      const code = await runReportsCli(argv, deps);
      return { code, out, err };
    },
  };
}

async function seed(c: Cli, count: number, start = TEST_EPOCH_MS - count * 60_000) {
  const records: BugReportRecord[] = [];
  for (let i = 0; i < count; i++) {
    records.push(
      await c.repo.insert(
        reportInput(ACCOUNT, { description: `Hlášení číslo ${i}: něco se rozbilo.` }),
        new Date(start + i * 60_000),
      ),
    );
  }
  return records;
}

describe('parseReportsArgs', () => {
  it('parses every command with defaults', () => {
    expect(parseReportsArgs(['list'])).toEqual({
      ok: true,
      command: { kind: 'list', status: 'new', limit: DEFAULT_LIST_LIMIT, json: false },
    });
    expect(parseReportsArgs(['list', '--status', 'all', '--limit', '5', '--json'])).toEqual({
      ok: true,
      command: { kind: 'list', status: 'all', limit: 5, json: true },
    });
    expect(parseReportsArgs(['list', '--status=seen'])).toMatchObject({
      command: { status: 'seen' },
    });
    expect(parseReportsArgs(['show', 'AB12CD34'])).toEqual({
      ok: true,
      command: { kind: 'show', reference: 'ab12cd34', json: false },
    });
    expect(parseReportsArgs(['mark', 'ab12cd34', 'resolved'])).toEqual({
      ok: true,
      command: { kind: 'mark', reference: 'ab12cd34', status: 'resolved' },
    });
    expect(parseReportsArgs(['stats'])).toEqual({
      ok: true,
      command: { kind: 'stats', json: false },
    });
    expect(parseReportsArgs(['purge'])).toEqual({
      ok: true,
      command: { kind: 'purge', days: null },
    });
    expect(parseReportsArgs(['purge', '--days', '30'])).toEqual({
      ok: true,
      command: { kind: 'purge', days: 30 },
    });
    expect(parseReportsArgs(['--help'])).toEqual({ ok: true, command: { kind: 'help' } });
    expect(parseReportsArgs(['help'])).toEqual({ ok: true, command: { kind: 'help' } });
    expect(parseReportsArgs(['list', '-h'])).toEqual({ ok: true, command: { kind: 'help' } });
  });

  it('rejects bad input with a message', () => {
    const bad: string[][] = [
      [],
      ['nope'],
      ['list', '--status', 'closed'],
      ['list', '--limit', '0'],
      ['list', '--limit', '501'],
      ['list', '--limit', '1e2'],
      ['list', '--limit', '-5'],
      ['list', 'extra'],
      ['list', '--days', '3'],
      ['list', '--unknown'],
      ['show'],
      ['show', 'ab12'],
      ['show', '%%%%%%%%'],
      ['show', 'ab12cd34', 'more'],
      ['show', 'ab12cd34', '--status', 'new'],
      ['mark', 'ab12cd34'],
      ['mark', 'ab12cd34', 'closed'],
      ['mark', 'xyz', 'seen'],
      ['mark', 'ab12cd34', 'seen', '--json'],
      ['stats', 'x'],
      ['purge', '--days', '0'],
      ['purge', '--days', '3651'],
      ['purge', '--days', 'ten'],
      ['purge', 'now'],
      ['constructor'],
      ['toString'],
    ];
    for (const argv of bad) {
      const result = parseReportsArgs(argv);
      expect(result.ok, argv.join(' ')).toBe(false);
      if (!result.ok) expect(result.error.length).toBeGreaterThan(0);
    }
  });

  it('reads BUG_REPORT_RETENTION_DAYS strictly', () => {
    expect(retentionDaysFromEnv(undefined)).toBeUndefined();
    expect(retentionDaysFromEnv('')).toBeUndefined();
    expect(retentionDaysFromEnv(' 120 ')).toBe(120);
    expect(retentionDaysFromEnv('abc')).toBeInstanceOf(Error);
    expect(retentionDaysFromEnv('0')).toBeInstanceOf(Error);
  });
});

describe('formatting helpers', () => {
  it('terminalSafe strips control characters and escape sequences', () => {
    expect(terminalSafe('a\u001b[31mred\u001b[0m\u0007b')).toBe('a\uFFFD[31mred\uFFFD[0m\uFFFDb');
    expect(terminalSafe('line1\r\nline2\tx')).toBe('line1 line2 x');
    expect(terminalSafe('line1\r\nline2\rline3\tx', true)).toBe('line1\nline2\nline3  x');
    expect(terminalSafe('c1\u009bcsi bidi\u202eabc')).toBe('c1\uFFFDcsi bidi\uFFFDabc');
    expect(terminalSafe('Příliš žluťoučký kůň')).toBe('Příliš žluťoučký kůň');
  });

  it('terminalSafeJson escapes C1 controls and stays valid JSON', () => {
    const value = { text: 'x\u009b31my\u2028z\u001b' };
    const json = terminalSafeJson(value);
    for (const raw of ['\u001b', '\u009b', '\u2028']) expect(json.includes(raw)).toBe(false);
    expect(json).toContain('\\u009b');
    expect(JSON.parse(json)).toEqual(value);
  });

  it('preview: 60 code points, newlines flattened, ellipsis when cut', () => {
    expect(preview('krátký\npopis')).toBe('krátký popis');
    const long = '🐛'.repeat(70);
    expect(Array.from(preview(long))).toHaveLength(61);
    expect(preview(long).endsWith('…')).toBe(true);
  });

  it('isoMinute prints UTC to the minute', () => {
    expect(isoMinute(new Date(Date.UTC(2026, 11, 21, 9, 5, 59)))).toBe('2026-12-21T09:05Z');
  });

  it('formatList aligns columns and shows dashes for nulls', () => {
    const now = new Date(Date.UTC(2026, 11, 21, 9, 5));
    const record: BugReportRecord = {
      ...reportInput(ACCOUNT, { category: null, zoneId: null, description: 'Popis\npřes řádky' }),
      id: 'ab12cd34-0000-4000-8000-000000000000',
      status: 'new',
      createdAt: now,
      statusChangedAt: null,
      version: 1,
    };
    const lines = formatList([record]).trimEnd().split('\n');
    expect(lines[0]).toMatch(/^REF\s+CREATED\s+STATUS\s+CATEGORY\s+CLIENT\s+ZONE\s+DESCRIPTION$/);
    expect(lines[1]).toMatch(
      /^ab12cd34\s+2026-12-21T09:05Z\s+new\s+-\s+20261221\.1200\s+-\s+Popis přes řádky$/,
    );
    expect(lines[0]!.indexOf('CREATED')).toBe(lines[1]!.indexOf('2026'));
  });

  it('formatReport prints every field, the multi-line description and the errors', () => {
    const record: BugReportRecord = {
      ...reportInput(ACCOUNT, {
        description: 'První řádek\nDruhý řádek \u001b[2J',
        characterId: '0b6c3f0e-4f3a-4c1e-9a55-2d0f6f1c9b10',
      }),
      id: 'ab12cd34-0000-4000-8000-000000000000',
      status: 'seen',
      createdAt: new Date(TEST_EPOCH_MS),
      statusChangedAt: new Date(TEST_EPOCH_MS + 1000),
      version: 2,
    };
    const text = formatReport(record);
    expect(text).toContain('id              ab12cd34-0000-4000-8000-000000000000');
    expect(text).toContain('status          seen');
    expect(text).toContain('character       0b6c3f0e-4f3a-4c1e-9a55-2d0f6f1c9b10');
    expect(text).toContain('position        x 10.5, z -4.0');
    expect(text).toContain('viewport        1280×720');
    expect(text).toContain('user agent      TestAgent/1.0');
    expect(text).toContain('description:\n  První řádek\n  Druhý řádek \uFFFD[2J');
    expect(text).toContain('client errors (1):');
    expect(text).toMatch(/\[error\] boom @ main\.js:1:1/);
    expect(text).not.toContain('\u001b');
  });

  it('formatReport says what the player saw and how to open it, and nothing of it without a view', () => {
    const record: BugReportRecord = {
      ...reportInput(ACCOUNT, {
        posX: 919.4,
        posZ: 540.1,
        characterLevel: 23,
        characterClass: 'class.rune_mage',
        view: REPORT_VIEW,
      }),
      id: 'ab12cd34-0000-4000-8000-000000000000',
      status: 'new',
      createdAt: new Date(0),
      statusChangedAt: null,
      version: 1,
    };
    const text = formatReport(record);
    expect(text).toContain('level, class    23, class.rune_mage');
    expect(text).toContain(
      [
        'view:',
        '  camera  look 135.5°, tilt 42°, distance 21.5 m',
        '  figure  heading 90°, floor 12.4 m',
        '  world   time 0.93, rain, sea 0.4 rising',
        '  client  quality medium, mouse, windows skills, target mob.ash_stoker',
        '  open    /?debug=photo&x=919.40&z=540.10&h=0&look=135.5&',
      ].join('\n'),
    );
    expect(text).toContain('&class=rune_mage\n');
    expect(formatReport({ ...record, view: null })).not.toContain('view:');
  });

  it('formatReport survives an out-of-range client error timestamp', () => {
    const record: BugReportRecord = {
      ...reportInput(ACCOUNT, {
        clientErrors: [
          { atMs: 9e15, kind: 'error', message: 'from a hostile client' },
          { atMs: 0, kind: 'console', message: 'epoch' },
        ],
      }),
      id: 'ab12cd34-0000-4000-8000-000000000001',
      status: 'new',
      createdAt: new Date(TEST_EPOCH_MS),
      statusChangedAt: null,
      version: 1,
    };
    const text = formatReport(record);
    expect(text).toContain('  ? [error] from a hostile client');
    expect(text).toContain('  1970-01-01T00:00:00.000Z [console] epoch');
  });
});

describe('runReportsCli', () => {
  it('help and usage errors', async () => {
    const c = cli();
    expect(await c.run('--help')).toEqual({ code: EXIT_OK, out: REPORTS_USAGE, err: '' });
    const usage = await c.run('frobnicate');
    expect(usage.code).toBe(EXIT_USAGE);
    expect(usage.err).toContain('unknown command: frobnicate');
    expect(usage.err).toContain('Usage: reports');
    expect(usage.out).toBe('');
  });

  it('list: default status new and limit, --status all, --limit, empty message', async () => {
    const c = cli();
    expect(await c.run('list')).toMatchObject({ code: 0, out: 'No bug reports (status new).\n' });
    const records = await seed(c, 25);
    await c.repo.setStatus(records[24]!.id, 'resolved', 1, new Date(TEST_EPOCH_MS));
    const list = await c.run('list');
    expect(list.code).toBe(EXIT_OK);
    const rows = list.out.trimEnd().split('\n').slice(1);
    expect(rows).toHaveLength(DEFAULT_LIST_LIMIT);
    // newest "new" report first (record 24 is resolved)
    expect(rows[0]!.startsWith(records[23]!.id.slice(0, 8))).toBe(true);
    const all = await c.run('list', '--status', 'all', '--limit', '3');
    const allRows = all.out.trimEnd().split('\n').slice(1);
    expect(allRows.map((row) => row.slice(0, 8))).toEqual(
      [records[24], records[23], records[22]].map((r) => r!.id.slice(0, 8)),
    );
    expect(allRows[0]).toContain('resolved');
  });

  it('list --json prints one parseable document with full records', async () => {
    const c = cli();
    const [record] = await seed(c, 1);
    const { code, out } = await c.run('list', '--json');
    expect(code).toBe(EXIT_OK);
    const parsed = JSON.parse(out) as { reports: Record<string, unknown>[] };
    expect(parsed.reports).toHaveLength(1);
    expect(parsed.reports[0]).toMatchObject({
      id: record!.id,
      description: record!.description,
      createdAt: record!.createdAt.toISOString(),
      statusChangedAt: null,
      clientErrors: record!.clientErrors,
    });
  });

  it('show: full report, --json, not found, ambiguous', async () => {
    const c = cli();
    const [record] = await seed(c, 1);
    const shown = await c.run('show', record!.id.slice(0, 8).toUpperCase());
    expect(shown.code).toBe(EXIT_OK);
    expect(shown.out).toContain(`id              ${record!.id}`);
    expect(shown.out).toContain('Hlášení číslo 0');
    const json = await c.run('show', record!.id, '--json');
    expect(JSON.parse(json.out)).toMatchObject({ id: record!.id, status: 'new' });

    const missing = await c.run('show', 'ffffffff');
    expect(missing.code).toBe(EXIT_ERROR);
    expect(missing.err).toContain('No bug report matches ffffffff');

    const { prefix, ids } = ambiguousIds();
    c.nextIds.push(...ids);
    await seed(c, 2);
    const ambiguous = await c.run('show', prefix);
    expect(ambiguous.code).toBe(EXIT_ERROR);
    expect(ambiguous.err).toContain('ambiguous');
    expect((await c.run('show', ids[1].slice(0, 10))).code).toBe(EXIT_OK);
  });

  it('mark: changes the status once, reports no-ops, conflicts and unknown refs', async () => {
    const c = cli();
    const [record] = await seed(c, 1);
    const ref = record!.id.slice(0, 8);
    expect(await c.run('mark', ref, 'seen')).toEqual({
      code: EXIT_OK,
      out: `Bug report ${ref}: new -> seen.\n`,
      err: '',
    });
    expect(c.repo.all()[0]).toMatchObject({ status: 'seen', version: 2 });
    expect(c.repo.all()[0]?.statusChangedAt?.getTime()).toBe(TEST_EPOCH_MS);
    expect(await c.run('mark', ref, 'seen')).toMatchObject({
      code: EXIT_OK,
      out: `Bug report ${ref} is already seen.\n`,
    });
    expect(c.repo.all()[0]?.version).toBe(2);
    expect((await c.run('mark', 'ffffffff', 'seen')).code).toBe(EXIT_ERROR);

    // A concurrent change between read and update → exit 1, nothing overwritten.
    const racing = cli({
      repo: {
        ...c.repo,
        setStatus: () => Promise.resolve(false),
        findByReference: (r) => c.repo.findByReference(r),
      },
    });
    const conflict = await racing.run('mark', ref, 'resolved');
    expect(conflict.code).toBe(EXIT_ERROR);
    expect(conflict.err).toContain('changed meanwhile');
  });

  it('stats: counts, total, oldest and newest (text and JSON)', async () => {
    const c = cli();
    expect((await c.run('stats')).out).toContain('oldest    -');
    const records = await seed(c, 3, Date.UTC(2026, 11, 1, 8, 0));
    await c.repo.setStatus(records[0]!.id, 'resolved', 1, new Date(TEST_EPOCH_MS));
    const text = await c.run('stats');
    expect(text.code).toBe(EXIT_OK);
    expect(text.out).toBe(
      [
        'new       2',
        'seen      0',
        'resolved  1',
        'total     3',
        'oldest    2026-12-01T08:00Z',
        'newest    2026-12-01T08:02Z',
        '',
      ].join('\n'),
    );
    const json = JSON.parse((await c.run('stats', '--json')).out) as Record<string, unknown>;
    expect(json).toEqual({
      counts: { new: 2, seen: 0, resolved: 1 },
      total: 3,
      oldest: '2026-12-01T08:00:00.000Z',
      newest: '2026-12-01T08:02:00.000Z',
    });
  });

  it('purge: --days, BUG_REPORT_RETENTION_DAYS default, 90 days fallback', async () => {
    const c = cli();
    await c.repo.insert(reportInput(ACCOUNT), new Date(TEST_EPOCH_MS - 100 * DAY_MS));
    await c.repo.insert(reportInput(ACCOUNT), new Date(TEST_EPOCH_MS - 50 * DAY_MS));
    await c.repo.insert(reportInput(ACCOUNT), new Date(TEST_EPOCH_MS - 10 * DAY_MS));
    const fallback = await c.run('purge');
    expect(fallback.code).toBe(EXIT_OK);
    expect(fallback.out).toContain('Deleted 1 bug report(s) older than 90 days');
    expect(fallback.out).toContain(new Date(TEST_EPOCH_MS - 90 * DAY_MS).toISOString());
    const env = cli({ retentionDays: 30 });
    await env.repo.insert(reportInput(ACCOUNT), new Date(TEST_EPOCH_MS - 50 * DAY_MS));
    expect((await env.run('purge')).out).toContain('Deleted 1 bug report(s) older than 30 days');
    expect((await c.run('purge', '--days', '20')).out).toContain(
      'Deleted 1 bug report(s) older than 20 days',
    );
    expect(c.repo.all()).toHaveLength(1);
  });

  it('a repository failure prints `error: …` and exits 1 (never throws)', async () => {
    const failing = cli({
      repo: {
        ...createMemoryBugReportRepository(),
        list: () => Promise.reject(new Error('connect ECONNREFUSED 127.0.0.1:5432\u001b[2J')),
      },
    });
    const result = await failing.run('list');
    expect(result.code).toBe(EXIT_ERROR);
    expect(result.err).toBe('error: connect ECONNREFUSED 127.0.0.1:5432\uFFFD[2J\n');
  });
});

describe('reports entry point (tsx, no database)', () => {
  const run = (...args: string[]) =>
    spawnSync('node_modules/.bin/tsx', ['src/cli/reports.ts', ...args], {
      cwd: SERVER_DIR,
      encoding: 'utf8',
      // An unreachable database: usage paths must exit before connecting.
      env: { ...process.env, DATABASE_URL: 'postgres://nobody:x@127.0.0.1:1/none' },
      timeout: 30_000,
    });

  it('exits 2 on a usage error and 0 on --help without touching the database', () => {
    const usage = run('bogus');
    expect(usage.status).toBe(EXIT_USAGE);
    expect(usage.stderr).toContain('unknown command: bogus');
    const help = run('--help');
    expect(help.status).toBe(EXIT_OK);
    expect(help.stdout).toContain('Usage: reports');
  });

  it('exits 1 with a short error when the database is unreachable (no URL in the output)', () => {
    const result = run('stats');
    expect(result.status).toBe(EXIT_ERROR);
    expect(result.stderr).toMatch(/^error: /);
    expect(result.stderr).not.toContain('nobody:x');
    expect(result.stdout).toBe('');
  });
});
