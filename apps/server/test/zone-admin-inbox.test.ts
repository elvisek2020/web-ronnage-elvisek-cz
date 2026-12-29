/**
 * M4.12 ZoneAdmin bug report inbox unit tests (docs/milestones/M4.12.md §6.3, ADR 0045): the pure
 * wire mappers (`bugReportSummaryOf`, `bugReportDetailOf`, preview, account reference, unknown
 * category), the page with counts, and `markBugReport` over the in-memory repository: transitions,
 * a lost version race retried once, a report gone in between, a race lost twice and DB errors.
 */
import { ADMIN_TOOLS_LIMITS, GM_BUG_REPORT_STATUSES } from '@ronnage/protocol';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import {
  BUG_REPORT_STATUSES,
  type BugReportInboxRecord,
  type BugReportRepository,
} from '../src/bug-reports/types';
import {
  createMemoryBugReportRepository,
  type MemoryBugReportRepository,
} from '../src/persistence/memory-bug-reports';
import {
  accountRefOf,
  bugReportDetailOf,
  bugReportSummaryOf,
  previewOf,
  ZoneAdmin,
} from '../src/rooms/zone-admin';
import { REPORT_VIEW, reportInput } from './bug-report-cases';

const NOW = Date.UTC(2026, 11, 22, 12, 0, 0);
const ACCOUNT = 'abcdef12-3456-4789-8abc-def012345678';
const CHARACTER = '0fedcba9-8765-4321-8abc-def012345678';

function record(overrides: Partial<BugReportInboxRecord> = {}): BugReportInboxRecord {
  return {
    ...reportInput(ACCOUNT, { characterId: CHARACTER }),
    id: '12345678-aaaa-4bbb-8ccc-dddddddddddd',
    status: 'new',
    createdAt: new Date(NOW),
    statusChangedAt: null,
    version: 1,
    characterName: 'Hlasatel',
    characterDeleted: false,
    ...overrides,
  };
}

function adminWith(reports: BugReportRepository | null | undefined): ZoneAdmin {
  return new ZoneAdmin(
    {
      zoneId: 'zone.test',
      content: { zones: {} },
      repository: null,
      monitor: null,
      ...(reports === undefined ? {} : { reports }),
      log: pino({ level: 'silent' }),
      now: () => NOW,
    },
    {
      members: () => [],
      levelOf: () => 1,
      isDead: () => false,
      positionOf: () => undefined,
    },
  );
}

describe('bug report wire mappers', () => {
  it('keeps the statuses equal to the protocol', () => {
    expect([...BUG_REPORT_STATUSES]).toEqual([...GM_BUG_REPORT_STATUSES]);
  });

  it('previewOf cuts at code points and appends an ellipsis only when cut', () => {
    expect(previewOf('krátké')).toBe('krátké');
    const exact = 'ž'.repeat(ADMIN_TOOLS_LIMITS.bugReportPreviewCodePoints);
    expect(previewOf(exact)).toBe(exact);
    // Astral characters count as one code point each (never split into surrogates).
    const long = '😀'.repeat(ADMIN_TOOLS_LIMITS.bugReportPreviewCodePoints + 5);
    const cut = previewOf(long);
    expect(Array.from(cut)).toHaveLength(ADMIN_TOOLS_LIMITS.bugReportPreviewCodePoints + 1);
    expect(cut.endsWith('…')).toBe(true);
    expect(previewOf('abcdef', 3)).toBe('abc…');
  });

  it('summary: reference, account prefix, epoch ms, error count, preview', () => {
    const summary = bugReportSummaryOf(record({ description: 'x'.repeat(300) }));
    expect(summary).toEqual({
      id: '12345678-aaaa-4bbb-8ccc-dddddddddddd',
      ref: '12345678',
      createdAt: NOW,
      status: 'new',
      category: 'graphics',
      characterName: 'Hlasatel',
      accountRef: 'abcdef12',
      zoneId: 'zone.vale',
      clientVersion: '20261221.1200',
      preview: `${'x'.repeat(ADMIN_TOOLS_LIMITS.bugReportPreviewCodePoints)}…`,
      errorCount: 1,
    });
    expect(accountRefOf(ACCOUNT)).toBe('abcdef12');
    // M4.11: a soft-deleted character keeps its name and is marked.
    expect(bugReportSummaryOf(record({ characterDeleted: true }))).toMatchObject({
      characterName: 'Hlasatel',
      characterDeleted: true,
    });
  });

  it('detail: every field, nullable position/viewport, unknown category dropped', () => {
    const changed = new Date(NOW + 60_000);
    expect(bugReportDetailOf(record({ statusChangedAt: changed, status: 'seen' }))).toEqual({
      id: '12345678-aaaa-4bbb-8ccc-dddddddddddd',
      ref: '12345678',
      createdAt: NOW,
      status: 'seen',
      category: 'graphics',
      characterName: 'Hlasatel',
      accountRef: 'abcdef12',
      zoneId: 'zone.vale',
      clientVersion: '20261221.1200',
      errorCount: 1,
      description: 'Stromy blikají při otáčení kamery.',
      serverVersion: '20261221.1201',
      statusChangedAt: NOW + 60_000,
      position: { x: 10.5, z: -4 },
      viewport: { width: 1280, height: 720 },
      userAgent: 'TestAgent/1.0',
      errors: [{ atMs: 1, kind: 'error', message: 'boom', source: 'main.js:1:1' }],
    });
    const bare = bugReportDetailOf(
      record({
        category: 'ufo' as never,
        posX: 1,
        posZ: null,
        viewportWidth: null,
        userAgent: null,
        characterName: null,
        clientErrors: [],
      }),
    );
    expect(bare).toMatchObject({
      category: null,
      position: null,
      viewport: null,
      userAgent: null,
      characterName: null,
      errorCount: 0,
      errors: [],
    });
  });

  it('detail: level, class and view of the player only when they are known', () => {
    const said = { characterLevel: 7, characterClass: 'class.warden', view: REPORT_VIEW };
    expect(bugReportDetailOf(record(said))).toMatchObject(said);
    for (const key of Object.keys(said)) {
      expect(bugReportDetailOf(record())).not.toHaveProperty(key);
    }
  });

  it('never carries an e-mail or the full account id', () => {
    const json = JSON.stringify([bugReportSummaryOf(record()), bugReportDetailOf(record())]);
    expect(json).not.toContain('@');
    expect(json).not.toContain(ACCOUNT);
  });
});

describe('ZoneAdmin inbox', () => {
  it('is disabled without a repository', () => {
    expect(adminWith(undefined).bugReportsEnabled()).toBe(false);
    expect(adminWith(null).bugReportsEnabled()).toBe(false);
    expect(adminWith(createMemoryBugReportRepository()).bugReportsEnabled()).toBe(true);
  });

  it('pages newest first with counts, echoes the filter and cursor', async () => {
    const repo = createMemoryBugReportRepository();
    const rows = [];
    for (let i = 0; i < 3; i++) {
      rows.push(await repo.insert(reportInput(ACCOUNT), new Date(NOW + i * 1000)));
    }
    await repo.setStatus(rows[0]!.id, 'resolved', 1, new Date(NOW));
    const admin = adminWith(repo);
    const first = await admin.bugReportsPage({ status: 'all', limit: 2 });
    expect(first).toMatchObject({
      status: 'all',
      before: null,
      hasMore: true,
      counts: { new: 2, seen: 0, resolved: 1 },
    });
    expect(first.reports.map((r) => r.id)).toEqual([rows[2]!.id, rows[1]!.id]);
    const next = await admin.bugReportsPage({ status: 'all', limit: 2, before: rows[1]!.id });
    expect(next).toMatchObject({ before: rows[1]!.id, hasMore: false });
    expect(next.reports.map((r) => r.id)).toEqual([rows[0]!.id]);
    const onlyNew = await admin.bugReportsPage({ status: 'new', limit: 50 });
    expect(onlyNew.reports.map((r) => r.status)).toEqual(['new', 'new']);
  });

  it('marks every transition, also back to new and to the same status', async () => {
    const repo = createMemoryBugReportRepository();
    const admin = adminWith(repo);
    const stored = await repo.insert(reportInput(ACCOUNT), new Date(NOW));
    for (const status of ['seen', 'resolved', 'resolved', 'new', 'resolved'] as const) {
      const current = await repo.findById(stored.id);
      const outcome = await admin.markBugReport(current!, status);
      expect(outcome.ok).toBe(true);
      if (outcome.ok) {
        expect(outcome.message.report).toMatchObject({ status, statusChangedAt: NOW });
        expect(outcome.message.counts[status]).toBe(1);
      }
    }
    expect((await repo.findById(stored.id))?.version).toBe(6);
  });

  it('retries a lost version race once with the fresh version', async () => {
    const repo = createMemoryBugReportRepository();
    const stored = await repo.insert(reportInput(ACCOUNT), new Date(NOW));
    const stale = (await repo.findById(stored.id))!;
    // Somebody else (the CLI) changed it in between.
    await repo.setStatus(stored.id, 'seen', 1, new Date(NOW));
    const outcome = await adminWith(repo).markBugReport(stale, 'resolved');
    expect(outcome).toMatchObject({ ok: true, message: { report: { status: 'resolved' } } });
    expect((await repo.findById(stored.id))?.version).toBe(3);
  });

  it('a report gone in between → bug_report_not_found; a race lost twice → error', async () => {
    const repo = createMemoryBugReportRepository();
    const stored = await repo.insert(reportInput(ACCOUNT), new Date(NOW));
    const stale = (await repo.findById(stored.id))!;
    await repo.deleteOlderThan(new Date(NOW + 1));
    expect(await adminWith(repo).markBugReport(stale, 'seen')).toEqual({
      ok: false,
      reason: 'bug_report_not_found',
    });

    const racing = createMemoryBugReportRepository();
    const row = await racing.insert(reportInput(ACCOUNT), new Date(NOW));
    let bumps = 0;
    const alwaysLosing: BugReportRepository = {
      ...racing,
      async setStatus(id, status, expectedVersion, now) {
        // Another writer always wins first.
        const current = await racing.findById(id);
        bumps += 1;
        await racing.setStatus(id, 'seen', current!.version, now);
        return racing.setStatus(id, status, expectedVersion, now);
      },
    };
    expect(
      await adminWith(alwaysLosing).markBugReport(
        { ...row, characterName: null, characterDeleted: false },
        'resolved',
      ),
    ).toEqual({
      ok: false,
      reason: 'error',
    });
    expect(bumps).toBe(2);
  });

  it('answers error on a database failure (never rejects)', async () => {
    const repo: MemoryBugReportRepository = createMemoryBugReportRepository();
    const stored = await repo.insert(reportInput(ACCOUNT), new Date(NOW));
    const current = (await repo.findById(stored.id))!;
    repo.failMethod('setStatus');
    expect(await adminWith(repo).markBugReport(current, 'seen')).toEqual({
      ok: false,
      reason: 'error',
    });
    repo.failMethod('setStatus', false);
    repo.failMethod('countByStatus');
    expect(await adminWith(repo).markBugReport(current, 'seen')).toEqual({
      ok: false,
      reason: 'error',
    });
    await expect(adminWith(repo).bugReportsPage({ status: 'all', limit: 5 })).rejects.toThrow();
  });
});
