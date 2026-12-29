/// <reference types="node" />
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { GmBugReportDetail, GmBugReportSummary, GmBugReportsMessage } from '@ronnage/protocol';
import {
  ADMIN_BUG_PAGE,
  INITIAL_BUG_INBOX,
  bugBadgeCount,
  bugCategoryKey,
  bugDetailActions,
  bugFilterLabel,
  bugFilterTotal,
  bugNeighbour,
  bugPlace,
  bugViewRows,
  firstPageRequest,
  inboxAfterPage,
  inboxAfterReport,
  inboxDisabled,
  inboxSelecting,
  inboxWithFilter,
  inboxWithoutReport,
  isRowDimmed,
  nextNewAfterMark,
  nextPageRequest,
  previewOf,
  toGmBugReport,
  toGmBugReports,
} from './admin-bugs';
import { createTranslator } from '../i18n/translator';
import { TEST_WORLD_GUIDE } from '../world-guide';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const summary = (n: number, patch: Partial<GmBugReportSummary> = {}): GmBugReportSummary => ({
  id: id(n),
  ref: id(n).slice(0, 8),
  createdAt: 1_000_000 - n,
  status: 'new',
  category: 'graphics',
  characterName: 'Bořivoj',
  accountRef: '5c1e9a00',
  zoneId: 'zone.vale',
  clientVersion: '20261222.0536',
  preview: 'Strom se vykresluje přes hradbu',
  errorCount: 1,
  ...patch,
});

const detail = (n: number, patch: Partial<GmBugReportDetail> = {}): GmBugReportDetail => {
  const { preview: _preview, ...rest } = summary(n);
  return {
    ...rest,
    description: 'Strom se vykresluje přes hradbu u brány.',
    serverVersion: '20261222.0536',
    statusChangedAt: null,
    position: { x: 112.4, z: 94.6 },
    viewport: { width: 1920, height: 1080 },
    userAgent: 'Mozilla/5.0',
    errors: [{ atMs: 5, kind: 'error', message: 'TypeError', source: 'app.js:1:2' }],
    ...patch,
  };
};

const counts = { new: 3, seen: 5, resolved: 12 };

const page = (
  reports: GmBugReportSummary[],
  patch: Partial<GmBugReportsMessage> = {},
): GmBugReportsMessage => ({
  status: 'new',
  before: null,
  reports,
  hasMore: false,
  counts,
  ...patch,
});

describe('bug report guards', () => {
  it('gm_bug_reports keeps valid rows, drops malformed ones, caps the page', () => {
    const parsed = toGmBugReports({
      ...page([]),
      reports: [
        summary(1),
        { ...summary(2), status: 'lost' },
        { ...summary(3), id: 'nope' },
        summary(4),
      ],
    });
    expect(parsed?.reports.map((row) => row.id)).toEqual([id(1), id(4)]);
    const many = toGmBugReports(page(Array.from({ length: 60 }, (_, i) => summary(i + 1))));
    expect(many?.reports).toHaveLength(50);
    expect(toGmBugReports({ ...page([]), counts: { new: -1, seen: 0, resolved: 0 } })).toBeNull();
    expect(toGmBugReports({ ...page([]), status: 'open' })).toBeNull();
    expect(toGmBugReports({ ...page([]), before: 'x' })).toBeNull();
    expect(toGmBugReports(null)).toBeNull();
  });

  it('gm_bug_report shows a measurement and survives a broken one (M4.16)', () => {
    const read = (performance: unknown) =>
      toGmBugReport({ report: { ...detail(1), performance }, counts })?.report;
    expect(read('Snímky: 60 FPS')?.performance).toBe('Snímky: 60 FPS');
    for (const broken of [undefined, '', 5, 'x'.repeat(5000)]) {
      expect(read(broken)).toBeDefined();
      expect(read(broken)).not.toHaveProperty('performance');
    }
  });

  it('gm_bug_report shows what the player saw and survives a broken one', () => {
    const view = {
      camera: { look: 135.5, tilt: 42, dist: 21.5 },
      heading: 90,
      floorM: 12.4,
      time: 0.93,
      weather: 'rain',
      quality: 'medium',
      touch: false,
      windows: [],
    };
    const read = (more: object) =>
      toGmBugReport({ report: { ...detail(1), ...more }, counts })?.report;
    const said = { characterLevel: 7, characterClass: 'class.warden', view };
    expect(read(said)).toMatchObject(said);
    const broken = read({ characterLevel: 'x', characterClass: 5, view: { ...view, time: 7 } });
    expect(broken).toEqual(detail(1));
  });

  it('gm_bug_report keeps a valid detail, drops malformed errors, refuses bad shapes', () => {
    const parsed = toGmBugReport({
      report: {
        ...detail(1),
        errors: [...detail(1).errors, { atMs: 1, kind: 'boom', message: '' }],
      },
      counts,
    });
    expect(parsed?.report.errors).toHaveLength(1);
    expect(parsed?.report.position).toEqual({ x: 112.4, z: 94.6 });
    expect(toGmBugReport({ report: { ...detail(1), position: { x: 'a' } }, counts })).toBeNull();
    expect(toGmBugReport({ report: { ...detail(1), category: 'weather' }, counts })).toBeNull();
    expect(
      toGmBugReport({ report: detail(1, { position: null, viewport: null }), counts }),
    ).not.toBeNull();
    expect(toGmBugReport({ report: detail(1) })).toBeNull();
  });
});

describe('inbox reducer', () => {
  it('page 1 replaces, the next page appends without duplicates', () => {
    let inbox = inboxAfterPage(
      INITIAL_BUG_INBOX,
      page([summary(1), summary(2)], { hasMore: true }),
    );
    expect(inbox.reports.map((row) => row.id)).toEqual([id(1), id(2)]);
    expect(inbox.loaded).toBe(true);
    expect(nextPageRequest(inbox)).toEqual({
      cmd: 'bug_reports_list',
      status: 'new',
      before: id(2),
      limit: ADMIN_BUG_PAGE,
    });
    inbox = inboxAfterPage(inbox, page([summary(2), summary(3)], { before: id(2) }));
    expect(inbox.reports.map((row) => row.id)).toEqual([id(1), id(2), id(3)]);
    expect(inbox.hasMore).toBe(false);
    expect(nextPageRequest(inbox)).toBeNull();
    // A stale next page (cursor no longer the last row) is ignored, a new page 1 replaces.
    const stale = inboxAfterPage(inbox, page([summary(9)], { before: id(1) }));
    expect(stale.reports).toHaveLength(3);
    expect(inboxAfterPage(inbox, page([summary(7)])).reports.map((row) => row.id)).toEqual([id(7)]);
  });

  it('a late page of another filter updates only the counts', () => {
    const inbox = inboxWithFilter(INITIAL_BUG_INBOX, 'seen');
    const after = inboxAfterPage(
      inbox,
      page([summary(1)], { counts: { new: 9, seen: 1, resolved: 0 } }),
    );
    expect(after.reports).toEqual([]);
    expect(after.counts?.new).toBe(9);
    expect(after.loaded).toBe(false);
    expect(firstPageRequest('seen')).toEqual({
      cmd: 'bug_reports_list',
      status: 'seen',
      limit: ADMIN_BUG_PAGE,
    });
  });

  it('gm_bug_report becomes the detail, updates the row and the counts; filter mismatch dims', () => {
    let inbox = inboxAfterPage(INITIAL_BUG_INBOX, page([summary(1), summary(2)]));
    inbox = inboxSelecting(inbox, id(2));
    expect(inbox.selectedId).toBe(id(2));
    const marked = { new: 2, seen: 6, resolved: 12 };
    inbox = inboxAfterReport(inbox, { report: detail(2, { status: 'seen' }), counts: marked });
    expect(inbox.detail?.status).toBe('seen');
    expect(inbox.counts).toEqual(marked);
    const row = inbox.reports.find((entry) => entry.id === id(2));
    expect(row?.status).toBe('seen');
    expect(row?.preview).toBe('Strom se vykresluje přes hradbu u brány.');
    expect(inbox.reports).toHaveLength(2);
    expect(row && isRowDimmed(row, inbox.filter)).toBe(true);
    expect(row && isRowDimmed(row, 'all')).toBe(false);
    expect(isRowDimmed(summary(1), 'new')).toBe(false);
  });

  it('a vanished report leaves the list and the detail; disabled clears everything', () => {
    let inbox = inboxAfterPage(INITIAL_BUG_INBOX, page([summary(1), summary(2)]));
    inbox = inboxAfterReport(inbox, { report: detail(1), counts });
    inbox = inboxWithoutReport(inbox, id(1));
    expect(inbox.reports.map((row) => row.id)).toEqual([id(2)]);
    expect(inbox.detail).toBeNull();
    expect(inbox.selectedId).toBeNull();
    expect(inboxWithoutReport(inbox, null)).toBe(inbox);
    const disabled = inboxDisabled(inbox);
    expect(disabled.disabled).toBe(true);
    expect(disabled.reports).toEqual([]);
    expect(bugBadgeCount(disabled.counts)).toBeNull();
  });
});

describe('inbox view helpers', () => {
  it('badge, filter labels, detail buttons, category, position, preview', () => {
    expect(bugBadgeCount(counts)).toBe(3);
    expect(bugBadgeCount({ new: 0, seen: 1, resolved: 0 })).toBeNull();
    expect(bugBadgeCount(null)).toBeNull();
    expect(bugFilterLabel('seen', counts)).toEqual({
      labelKey: 'ui.admin.bugs.filter_seen',
      count: 5,
    });
    expect(bugFilterLabel('all', counts)).toEqual({
      labelKey: 'ui.admin.bugs.filter_all',
      count: counts.new + counts.seen + counts.resolved,
    });
    expect(bugFilterLabel('new', null).count).toBeNull();
    expect(bugDetailActions('new')).toEqual(['seen', 'resolved']);
    expect(bugDetailActions('seen')).toEqual(['resolved', 'new']);
    expect(bugDetailActions('resolved')).toEqual(['new']);
    expect(bugCategoryKey('graphics')).toBe('ui.bug_report.category.graphics');
    expect(bugCategoryKey(null)).toBe('ui.bug_report.category_none');
    expect(bugPlace(detail(1), TEST_WORLD_GUIDE)).toEqual({
      zoneId: 'zone.vale',
      areaKey: null,
      x: 112,
      z: 95,
    });
    expect(
      bugPlace({ zoneId: 'zone.test', position: { x: 50.4, z: 10 } }, TEST_WORLD_GUIDE),
    ).toEqual({ zoneId: 'zone.test', areaKey: 'area.test.meadow', x: 50, z: 10 });
    expect(bugPlace({ zoneId: 'zone.test', position: { x: 5, z: 5 } }, null)?.areaKey).toBeNull();
    expect(bugPlace({ zoneId: 'zone.vale', position: null }, null)).toEqual({
      zoneId: 'zone.vale',
      areaKey: null,
      x: null,
      z: null,
    });
    expect(bugPlace({ zoneId: null, position: null }, null)).toBeNull();
    expect(bugFilterTotal('all', { new: 1, seen: 2, resolved: 3 })).toBe(6);
    expect(bugFilterTotal('seen', { new: 1, seen: 2, resolved: 3 })).toBe(2);
    expect(bugFilterTotal('new', null)).toBeNull();
    const listed = { ...INITIAL_BUG_INBOX, reports: [summary(1), summary(2), summary(3)] };
    expect(bugNeighbour(listed, 1)).toBe(id(1));
    expect(bugNeighbour(listed, -1)).toBe(id(3));
    expect(bugNeighbour({ ...listed, selectedId: id(2) }, 1)).toBe(id(3));
    expect(bugNeighbour({ ...listed, selectedId: id(3) }, 1)).toBeNull();
    expect(bugNeighbour({ ...listed, selectedId: id(1) }, -1)).toBeNull();
    expect(bugNeighbour(INITIAL_BUG_INBOX, 1)).toBeNull();
    expect(previewOf('a'.repeat(140))).toBe('a'.repeat(140));
    expect(previewOf('😀'.repeat(141))).toBe(`${'😀'.repeat(140)}…`);
  });

  it('round 3: after a mark the next new report opens (below first, then above)', () => {
    const listed = {
      ...INITIAL_BUG_INBOX,
      reports: [
        summary(1),
        summary(2, { status: 'seen' }),
        summary(3, { status: 'seen' }),
        summary(4),
      ],
    };
    expect(nextNewAfterMark(listed, id(2))).toBe(id(4));
    expect(nextNewAfterMark(listed, id(3))).toBe(id(4));
    const last = {
      ...listed,
      reports: [summary(1), summary(2, { status: 'resolved' }), summary(3, { status: 'seen' })],
    };
    expect(nextNewAfterMark(last, id(3))).toBe(id(1));
    // Returned to „new“, unknown id, or no other new report: stay.
    expect(nextNewAfterMark(listed, id(1))).toBeNull();
    expect(nextNewAfterMark(listed, id(9))).toBeNull();
    expect(
      nextNewAfterMark({ ...listed, reports: [summary(2, { status: 'seen' })] }, id(2)),
    ).toBeNull();
  });
});

// The real texts (needs `pnpm content:build`).
const FILE = new URL('../../../../content/dist/content.bundle.json', import.meta.url);
const texts = existsSync(FILE)
  ? (JSON.parse(readFileSync(FILE, 'utf8')) as { i18n: { cs: Record<string, string> } }).i18n.cs
  : null;

describe.skipIf(!texts)('what the player saw', () => {
  const t = createTranslator('cs', texts ?? {});
  const view = {
    camera: { look: 135.5, tilt: 42, dist: 21.5 },
    heading: 90,
    floorM: 12.4,
    time: 0.75,
    weather: 'rain',
    tide: { share: 0.4, rising: true },
    quality: 'medium',
    touch: true,
    windows: ['skills', 'finds'],
    target: 'mob.ash_stoker',
  };

  it('is told in words of the real catalogue', () => {
    expect(bugViewRows(view, t)).toEqual([
      ['Kamera', 'směr 135,5°, sklon 42°, vzdálenost 21,5 m'],
      ['Postoj', 'čelem 90°, výška podlahy 12,4 m'],
      ['Svět', 'Soumrak (18:00), Déšť, moře 40\u00a0% (přichází)'],
      ['Obraz', 'kvalita Střední, dotykový režim'],
      ['Otevřená okna', 'skills, finds'],
      ['Vybraný tvor', t('mob.ash_stoker.name')],
    ]);
  });

  it('keeps an id nobody has a word for, and leaves out what is not there', () => {
    const { tide: _tide, target: _target, ...least } = view;
    const rows = bugViewRows({ ...least, weather: 'hail', windows: [] }, t);
    expect(rows[2]).toEqual(['Svět', 'Soumrak (18:00), hail']);
    expect(rows.at(-1)).toEqual(['Otevřená okna', 'žádné']);
  });
});
