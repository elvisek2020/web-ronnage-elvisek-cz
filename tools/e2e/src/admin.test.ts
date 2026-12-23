/**
 * M4.10 + M4.12: pure helpers of the E2E scenario `admin` (gm_who checks, CLI JSON, audit
 * expectations; bug report inbox, player lookup, in-game ban, no-e-mail check, reports CLI).
 */
import {
  ADMIN_GM_COMMAND_NAMES,
  ADMIN_GM_REJECT_REASONS,
  ADMIN_QUIET_GM_COMMANDS,
  ADMIN_TOOLS_GM_COMMAND_NAMES,
  ADMIN_TOOLS_GM_REJECT_REASONS,
  BugReportRequestSchema,
  CharacterNameRefSchema,
  GmCommandSchema,
  type GmBugReportDetail,
  type GmBugReportMessage,
  type GmBugReportsMessage,
  type GmBugReportSummary,
  type GmPlayerMessage,
  type GmWhoEntry,
  type GmWhoMessage,
} from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import {
  ADMIN_E2E_CLIENT_VERSION,
  DEFAULT_REPORTS_CMD,
  adminAuditProblems,
  adminBugReport,
  bugReportDetailProblems,
  bugReportsProblems,
  cliBanProblems,
  freshAdminPlayers,
  noEmailProblems,
  parseHistoryBy,
  parseReportStatus,
  parseSanctions,
  parseStatusBy,
  playerProblems,
  reportsCommand,
  whoOrder,
  whoProblems,
  type ExpectedBugReportDetail,
  type ExpectedPlayer,
  type ExpectedWhoEntry,
  measuredSpeed,
  superAuditProblems,
} from './admin';

const entry = (overrides: Partial<GmWhoEntry> = {}): GmWhoEntry => ({
  entityId: 1,
  name: 'Velitelaaaaaaaa',
  level: 1,
  classId: 'class.warden',
  areaKey: 'area.greenhollow.town',
  role: 'gm',
  mutedUntil: null,
  dead: false,
  ...overrides,
});

const A: ExpectedWhoEntry = {
  name: 'Velitelaaaaaaaa',
  entityId: 1,
  classId: 'class.warden',
  role: 'gm',
};
const B: ExpectedWhoEntry = {
  name: 'Poutnikbbbbbbbb',
  entityId: 2,
  classId: 'class.rune_mage',
  role: 'player',
};

const who = (players: GmWhoEntry[], extra: Partial<GmWhoMessage> = {}): GmWhoMessage => ({
  zoneId: 'zone.greenhollow',
  total: players.length,
  truncated: false,
  players,
  ...extra,
});

describe('freshAdminPlayers', () => {
  it('makes valid letters-only names (3..16) on the .test domain', () => {
    const { a, b, c, d } = freshAdminPlayers(() => 0);
    expect(a.characterName).toBe('Velitelaaaaaaaa');
    expect(b.characterName).toBe('Poutnikaaaaaaaa');
    expect(c.characterName).toBe('Vyhnanecaaaaaaaa');
    expect(d.characterName).toBe('Kastelanaaaaaaaa');
    for (const player of [a, b, c, d]) {
      expect(CharacterNameRefSchema.safeParse(player.characterName).success).toBe(true);
      expect([...player.characterName].length).toBeLessThanOrEqual(16);
      expect(player.email).toMatch(/^e2e-admin-[abcd]-[0-9a-f]{12}@ronnage\.test$/);
    }
    expect(a.email.slice(-25)).toBe(d.email.slice(-25));
    expect(new Set([a, b, c, d].map((p) => p.label))).toEqual(new Set(['A', 'B', 'C', 'D']));
  });
});

describe('whoProblems', () => {
  const ok = who([
    entry({ entityId: 2, name: B.name, classId: B.classId, role: 'player', areaKey: null }),
    entry(),
  ]);

  it('accepts a sorted, consistent list with both characters', () => {
    expect(whoProblems(ok, [A, B], 'zone.greenhollow')).toEqual([]);
    expect(whoOrder('anna', 'Bára')).toBeLessThan(0);
    expect(whoOrder('Čeněk', 'cyril')).toBeGreaterThan(0);
  });

  it('names every deviation', () => {
    const bad = who(
      [
        entry({ name: 'Zed' }),
        entry({
          name: A.name,
          entityId: 9,
          classId: 'class.rune_mage',
          role: 'admin',
          level: 0,
          mutedUntil: 0,
          dead: true,
          areaKey: 'nope',
        }),
      ],
      { zoneId: 'zone.other', total: 1, truncated: true },
    );
    expect(whoProblems(bad, [A], 'zone.greenhollow')).toEqual([
      'zoneId zone.other, expected zone.greenhollow',
      'total 1 < 2 rows',
      'truncated true with total 1 and 2 rows',
      `rows not sorted by name: Zed before ${A.name}`,
      `${A.name}: entityId 9, expected 1`,
      `${A.name}: classId class.rune_mage, expected class.warden`,
      `${A.name}: role admin, expected gm`,
      `${A.name}: level 0`,
      `${A.name}: mutedUntil 0, expected null`,
      `${A.name}: dead`,
      `${A.name}: areaKey nope`,
    ]);
    expect(whoProblems(who([entry()]), [A, B])).toEqual([`${B.name} missing`]);
    // A truncated list may leave somebody out.
    expect(whoProblems(who([entry()], { total: 300, truncated: true }), [A, B])).toEqual([]);
  });
});

describe('maintenance CLI JSON', () => {
  const window = {
    id: '0b6a4d2e-1111-4222-8333-944455556666',
    shutdownAt: '2026-12-22T10:00:00.000Z',
    reason: 'update',
    announcedAt: '2026-12-22T09:50:00.000Z',
    announcedBy: 'gm:Velitelaaaaaaaa',
    cancelledAt: null,
    cancelledBy: null,
    completedAt: null,
    status: 'open',
  };

  it('parseStatusBy: null, or the window with announcedBy (pnpm header lines skipped)', () => {
    expect(parseStatusBy('> @ronnage/server maintenance\n\nnull\n')).toBeNull();
    const parsed = parseStatusBy(
      `> @ronnage/server maintenance status --json\n${JSON.stringify({ ...window, remainingMs: 5 })}\n`,
    );
    expect(parsed).toEqual({
      id: window.id,
      shutdownAt: Date.parse(window.shutdownAt),
      reason: 'update',
      announcedBy: 'gm:Velitelaaaaaaaa',
      cancelledBy: null,
    });
    expect(() => parseStatusBy('{"shutdownAt": "x"}')).toThrow(/without id/);
  });

  it('parseHistoryBy: newest first with cancelledBy', () => {
    const history = parseHistoryBy(
      JSON.stringify([
        { ...window, cancelledBy: 'gm:Velitelaaaaaaaa', status: 'cancelled' },
        { ...window, id: 'old', announcedBy: 'cli:e2e' },
      ]),
    );
    expect(history.map((w) => [w.id, w.announcedBy, w.cancelledBy])).toEqual([
      [window.id, 'gm:Velitelaaaaaaaa', 'gm:Velitelaaaaaaaa'],
      ['old', 'cli:e2e', null],
    ]);
    expect(() => parseHistoryBy('{"a": 1}')).toThrow(/expected a list/);
  });
});

describe('adminAuditProblems', () => {
  const gmLabel = 'gm:Velitelaaaaaaaa';
  const game = (command: string, result: string, actorLabel = gmLabel) => ({
    source: 'game',
    actorLabel,
    command,
    result,
  });
  const role = (value: string, targetLabel = 'Velitelaaaaaaaa') => ({
    source: 'cli',
    actorLabel: 'cli:e2e',
    command: 'role',
    targetLabel,
    params: { role: value, previous: 'player' },
    result: 'ok',
  });
  const expected = {
    gmLabel,
    game: [
      { command: 'who', result: 'ok' },
      { command: 'maintenance_announce', result: 'admin_only' },
    ],
    playerLabels: ['gm:Poutnikbbbbbbbb', 'gm:Vyhnanecccccccc'],
    roleChanges: [
      { target: 'Velitelaaaaaaaa', role: 'gm' },
      { target: 'Velitelaaaaaaaa', role: 'admin' },
      { target: 'Kastelandddddddd', role: 'admin' },
    ],
  };

  it('accepts the expected rows', () => {
    expect(
      adminAuditProblems(
        [
          game('who', 'ok'),
          game('maintenance_announce', 'admin_only'),
          role('gm'),
          role('admin'),
          role('admin', 'Kastelandddddddd'),
        ],
        expected,
      ),
    ).toEqual([]);
  });

  it('names missing rows, wrong results and rows of the player', () => {
    expect(
      adminAuditProblems(
        [
          game('who', 'error'),
          game('who', 'forbidden', 'gm:Poutnikbbbbbbbb'),
          game('ban', 'forbidden', 'gm:Vyhnanecccccccc'),
          game('ban', 'forbidden', 'gm:Vyhnanecccccccc'),
          role('gm'),
          role('player', 'Kastelandddddddd'),
        ],
        expected,
      ),
    ).toEqual([
      `missing game who → ok by ${gmLabel}`,
      `missing game maintenance_announce → admin_only by ${gmLabel}`,
      '1 audit row(s) by the player gm:Poutnikbbbbbbbb (refusals are not audited)',
      '2 audit row(s) by the player gm:Vyhnanecccccccc (refusals are not audited)',
      'missing cli role admin of Velitelaaaaaaaa',
      'missing cli role admin of Kastelandddddddd',
    ]);
  });
});

describe('admin protocol contract the scenario relies on', () => {
  it('knows the admin GM commands and their refusals', () => {
    expect(ADMIN_GM_COMMAND_NAMES).toEqual(['who', 'maintenance_announce', 'maintenance_cancel']);
    expect(Object.keys(ADMIN_GM_REJECT_REASONS)).toEqual(
      expect.arrayContaining(['admin_only', 'maintenance_open', 'no_maintenance']),
    );
    expect(GmCommandSchema.safeParse({ cmd: 'who' }).success).toBe(true);
    expect(
      GmCommandSchema.safeParse({ cmd: 'maintenance_announce', inS: 600, reason: 'update' })
        .success,
    ).toBe(true);
    expect(GmCommandSchema.safeParse({ cmd: 'maintenance_cancel' }).success).toBe(true);
  });
});

describe('admin tools protocol contract the scenario relies on (M4.12)', () => {
  it('knows the M4.12 commands, their refusals and the quiet list', () => {
    expect(ADMIN_TOOLS_GM_COMMAND_NAMES).toEqual([
      'ban',
      'unban',
      'player_lookup',
      'bug_reports_list',
      'bug_report_show',
      'bug_report_mark',
      'announce_history',
      'maintenance_history',
    ]);
    expect(Object.keys(ADMIN_TOOLS_GM_REJECT_REASONS)).toEqual(
      expect.arrayContaining(['not_banned', 'bug_report_not_found']),
    );
    expect(ADMIN_QUIET_GM_COMMANDS).toEqual(
      expect.arrayContaining(['player_lookup', 'bug_reports_list', 'bug_report_show']),
    );
    const id = '0b6a4d2e-1111-4222-8333-944455556666';
    for (const payload of [
      { cmd: 'ban', target: 'Vyhnanecaaaaaaaa', days: 1, reason: 'E2E test M4.12' },
      { cmd: 'ban', target: 'Vyhnanecaaaaaaaa', days: null, reason: 'x' },
      { cmd: 'unban', target: 'Vyhnanecaaaaaaaa' },
      { cmd: 'player_lookup', target: 'Vyhnanecaaaaaaaa' },
      { cmd: 'bug_reports_list', status: 'new', limit: 10 },
      { cmd: 'bug_reports_list', status: 'all', before: id, limit: 50 },
      { cmd: 'bug_report_show', id },
      { cmd: 'bug_report_mark', id, status: 'seen' },
      { cmd: 'mute', target: 'Vyhnanecaaaaaaaa', minutes: 5 },
    ]) {
      expect(GmCommandSchema.safeParse(payload).success, JSON.stringify(payload)).toBe(true);
    }
    // The reason of a ban is required; the page size is bounded.
    expect(GmCommandSchema.safeParse({ cmd: 'ban', target: 'Vyhnanec', days: 1 }).success).toBe(
      false,
    );
    expect(
      GmCommandSchema.safeParse({ cmd: 'bug_reports_list', status: 'new', limit: 51 }).success,
    ).toBe(false);
  });
});

describe('reportsCommand', () => {
  it('uses RONNAGE_E2E_REPORTS_CMD when set', () => {
    expect(reportsCommand({ RONNAGE_E2E_REPORTS_CMD: 'node dist/reports.js' })).toEqual([
      'node',
      'dist/reports.js',
    ]);
  });

  it('derives it from the moderation command (pnpm script or compiled file)', () => {
    expect(
      reportsCommand({
        RONNAGE_E2E_MODERATION_CMD: 'npx --yes pnpm@12.30.1 --filter @ronnage/server moderation',
      }),
    ).toEqual(['npx', '--yes', 'pnpm@12.30.1', '--filter', '@ronnage/server', 'reports']);
    expect(
      reportsCommand({
        RONNAGE_E2E_MODERATION_CMD: 'docker compose exec -T server node dist/moderation.js',
      }),
    ).toEqual(['docker', 'compose', 'exec', '-T', 'server', 'node', 'dist/reports.js']);
  });

  it('falls back to the dev default', () => {
    const fallback = DEFAULT_REPORTS_CMD.split(' ');
    expect(reportsCommand({})).toEqual(fallback);
    expect(reportsCommand({ RONNAGE_E2E_MODERATION_CMD: 'my-moderation-wrapper' })).toEqual(
      fallback,
    );
  });
});

const REPORT_ID = '1a2b3c4d-1111-4222-8333-944455556666';
const OTHER_ID = '0f0e0d0c-1111-4222-8333-944455556666';

describe('adminBugReport', () => {
  it('is a valid request with one error that carries an e-mail-like string', () => {
    const body = adminBugReport(
      '2c0f2ad6-1111-4222-8333-944455556666',
      'zone.vale',
      1_000_000,
      'cafe',
    );
    expect(BugReportRequestSchema.safeParse(body).success).toBe(true);
    expect(body.category).toBe('graphics');
    expect(body.context.errors).toHaveLength(1);
    expect(body.context.errors[0]?.message).toContain('@');
    expect(body.description).toContain('cafe');
    expect(body.context.clientVersion).toBe(ADMIN_E2E_CLIENT_VERSION);
  });
});

describe('noEmailProblems', () => {
  it('flags any "@" in the JSON', () => {
    expect(noEmailProblems('x', { a: 'gm:Velitel', b: [1, '[email]'] })).toEqual([]);
    expect(noEmailProblems('x', { a: 'hrac@ronnage.test' })[0]).toMatch(/^x: contains "@"/);
  });
});

const want: ExpectedBugReportDetail = {
  id: REPORT_ID,
  characterName: 'Poutnikbbbbbbbb',
  category: 'graphics',
  errorCount: 1,
  clientVersion: ADMIN_E2E_CLIENT_VERSION,
  status: 'new',
  descriptionIncludes: 'cafe',
  position: { x: 101.5, z: 88.25 },
  viewport: { width: 1920, height: 1080 },
  zoneId: 'zone.vale',
};

const summary = (overrides: Partial<GmBugReportSummary> = {}): GmBugReportSummary => ({
  id: REPORT_ID,
  ref: '1a2b3c4d',
  createdAt: 2_000,
  status: 'new',
  category: 'graphics',
  characterName: 'Poutnikbbbbbbbb',
  accountRef: '5c1e9a00',
  zoneId: 'zone.vale',
  clientVersion: ADMIN_E2E_CLIENT_VERSION,
  preview: 'E2E admin cafe: hradba…',
  errorCount: 1,
  ...overrides,
});

const counts = { new: 2, seen: 0, resolved: 4 };

describe('bugReportsProblems', () => {
  const page = (reports: GmBugReportSummary[], extra: Partial<GmBugReportsMessage> = {}) => ({
    status: 'new' as const,
    before: null,
    reports,
    hasMore: false,
    counts,
    ...extra,
  });
  const request = { status: 'new' as const, limit: 10 };

  it('accepts a page, newest first, with the report', () => {
    const older = summary({ id: OTHER_ID, ref: '0f0e0d0c', createdAt: 1_000, characterName: null });
    expect(bugReportsProblems(page([summary(), older]), request, want)).toEqual([]);
    // Equal times: the larger id comes first (created_at DESC, id DESC).
    expect(bugReportsProblems(page([summary({ createdAt: 1_000 }), older]), request, want)).toEqual(
      [],
    );
  });

  it('names every deviation', () => {
    const bad = page(
      [
        summary({
          id: OTHER_ID,
          ref: 'zzzzzzzz',
          createdAt: 1_000,
          status: 'seen',
          preview: 'x'.repeat(150),
        }),
        summary({
          status: 'seen',
          category: 'text',
          characterName: null,
          accountRef: 'user@x',
          clientVersion: '1',
          errorCount: 0,
          preview: 'nothing',
        }),
      ],
      { status: 'all', before: OTHER_ID, counts: { new: 0, seen: -1, resolved: 0 } },
    );
    expect(bugReportsProblems(bad, { status: 'new', limit: 1 }, want)).toEqual([
      'status all, expected new',
      `before ${OTHER_ID}, expected null`,
      '2 rows, limit 1',
      'gm_bug_reports: counts.seen -1',
      'counts.new 0, expected ≥ 1',
      'row zzzzzzzz: status seen under filter new',
      `row ${OTHER_ID}: ref zzzzzzzz`,
      'row zzzzzzzz: preview of 150 code points',
      'rows not newest first: zzzzzzzz before 1a2b3c4d',
      'row 1a2b3c4d: status seen under filter new',
      'row 1a2b3c4d: status seen, expected new',
      'row 1a2b3c4d: category text, expected graphics',
      'row 1a2b3c4d: characterName null, expected Poutnikbbbbbbbb',
      'row 1a2b3c4d: accountRef user@x',
      `row 1a2b3c4d: clientVersion 1, expected ${ADMIN_E2E_CLIENT_VERSION}`,
      'row 1a2b3c4d: errorCount 0, expected 1',
      'row 1a2b3c4d: preview without "cafe"',
      expect.stringMatching(/^gm_bug_reports: contains "@"/),
    ]);
    expect(bugReportsProblems(page([]), request, want)).toEqual(['report 1a2b3c4d missing']);
  });
});

describe('bugReportDetailProblems', () => {
  const detail = (overrides: Partial<GmBugReportDetail> = {}): GmBugReportMessage => {
    const { preview: _preview, ...base } = summary();
    return {
      report: {
        ...base,
        description: 'E2E admin cafe: hradba u tržiště problikává.',
        serverVersion: '20261222.0536',
        statusChangedAt: null,
        position: { x: 101.5, z: 88.25 },
        viewport: { width: 1920, height: 1080 },
        userAgent: 'node',
        errors: [
          { atMs: 1, kind: 'error', message: 'TypeError: for hrac.[email]', source: 'a.js:1:2' },
        ],
        ...overrides,
      },
      counts,
    };
  };

  it('accepts the full detail; a changed status needs statusChangedAt', () => {
    expect(bugReportDetailProblems(detail(), want)).toEqual([]);
    expect(
      bugReportDetailProblems(detail({ status: 'seen', statusChangedAt: 5 }), {
        ...want,
        status: 'seen',
      }),
    ).toEqual([]);
    expect(
      bugReportDetailProblems(detail({ status: 'seen' }), { ...want, status: 'seen' }),
    ).toEqual(['detail: statusChangedAt null after the change to seen']);
  });

  it('names missing fields and an unredacted error', () => {
    expect(
      bugReportDetailProblems(
        detail({
          description: 'other',
          serverVersion: ' ',
          zoneId: null,
          position: null,
          viewport: null,
          userAgent: null,
          errors: [{ atMs: 1, kind: 'error', message: 'for hrac@ronnage.test' }],
        }),
        want,
      ),
    ).toEqual([
      'detail: description without "cafe"',
      'detail: empty serverVersion',
      'detail: zoneId null, expected zone.vale',
      'detail: position null',
      'detail: viewport null',
      'detail: userAgent null',
      'detail: error message not redacted: for hrac@ronnage.test',
      expect.stringMatching(/^gm_bug_report: contains "@"/),
    ]);
  });
});

describe('playerProblems', () => {
  const now = 1_000_000;
  const player = (overrides: Partial<GmPlayerMessage> = {}): GmPlayerMessage => ({
    name: 'Vyhnanecaaaaaaaa',
    level: 1,
    classId: 'class.warden',
    accountRef: '5c1e9a00',
    role: 'player',
    online: true,
    own: false,
    bannedUntil: null,
    mutedUntil: null,
    sanctions: [],
    ...overrides,
  });
  const fresh: ExpectedPlayer = {
    name: 'Vyhnanecaaaaaaaa',
    classId: 'class.warden',
    role: 'player',
    online: true,
    own: false,
    banned: 'none',
    muted: 'none',
    sanctions: 0,
  };
  const sanction = (kind: 'mute' | 'ban', createdAt: number, by = 'gm:Velitelaaaaaaaa') => ({
    kind,
    createdAt,
    expiresAt: createdAt + 60_000,
    revokedAt: null,
    by,
    reason: null,
  });

  it('accepts a fresh online player and the banned + muted offline state', () => {
    expect(playerProblems(player(), fresh, now)).toEqual([]);
    expect(
      playerProblems(
        player({
          online: false,
          bannedUntil: now + 86_400_000,
          mutedUntil: now + 300_000,
          sanctions: [sanction('mute', 900), sanction('ban', 800)],
        }),
        {
          ...fresh,
          online: false,
          banned: 'until',
          muted: 'until',
          sanctions: 2,
          sanctionKinds: ['mute', 'ban'],
          by: 'gm:Velitelaaaaaaaa',
        },
        now,
      ),
    ).toEqual([]);
    expect(
      playerProblems(
        player({ bannedUntil: 0, mutedUntil: 0 }),
        {
          ...fresh,
          banned: 'permanent',
          muted: 'permanent',
        },
        now,
      ),
    ).toEqual([]);
  });

  it('names every deviation', () => {
    expect(
      playerProblems(
        player({
          name: 'Jiny',
          classId: 'class.rune_mage',
          level: 0,
          accountRef: 'a@b',
          role: 'gm',
          online: false,
          own: true,
          bannedUntil: now - 1,
          mutedUntil: 0,
          sanctions: [sanction('ban', 800), sanction('mute', 900, 'cli:e2e')],
        }),
        { ...fresh, banned: 'until', sanctionKinds: ['mute', 'ban'], by: 'gm:Velitelaaaaaaaa' },
        now,
      ),
    ).toEqual([
      'name Jiny, expected Vyhnanecaaaaaaaa',
      'classId class.rune_mage, expected class.warden',
      'level 0',
      'accountRef a@b',
      'role gm, expected player',
      'online false, expected true',
      'own true, expected false',
      `bannedUntil ${now - 1}, expected a time after ${new Date(now).toISOString()}`,
      'mutedUntil 0, expected null',
      '2 sanction(s), expected 0',
      'sanctions not newest first',
      'sanction kinds ban,mute, expected mute,ban',
      'sanction mute by cli:e2e, expected gm:Velitelaaaaaaaa',
      expect.stringMatching(/^gm_player: contains "@"/),
    ]);
  });
});

describe('moderation sanctions / reports show CLI JSON', () => {
  const at = Date.parse('2026-12-22T10:00:00.000Z');
  const sanctionsJson = (bannedUntil: string | null, sanctions: unknown[]) =>
    `> @ronnage/server moderation sanctions\n${JSON.stringify({
      target: { accountId: '5c1e9a00-1111-4222-8333-944455556666', label: 'Vyhnanecaaaaaaaa' },
      status: { role: 'player', bannedUntil, mute: null },
      sanctions,
    })}\n`;
  const banRow = {
    id: 'x',
    accountId: '5c1e9a00-1111-4222-8333-944455556666',
    kind: 'ban',
    reason: 'E2E test M4.12',
    createdAt: '2026-12-22T10:00:00.000Z',
    expiresAt: '2026-12-23T10:00:05.000Z',
    createdByAccountId: null,
    createdByLabel: 'gm:Velitelaaaaaaaa',
    revokedAt: null,
    revokedByLabel: null,
    version: 1,
  };

  it('parseSanctions + cliBanProblems: an active ban by the GM for about a day', () => {
    const view = parseSanctions(sanctionsJson('2026-12-23T10:00:05.000Z', [banRow]));
    expect(view.role).toBe('player');
    expect(view.bannedUntil).toBe(Date.parse('2026-12-23T10:00:05.000Z'));
    expect(view.sanctions[0]).toEqual({
      kind: 'ban',
      createdByLabel: 'gm:Velitelaaaaaaaa',
      reason: 'E2E test M4.12',
      expiresAt: Date.parse('2026-12-23T10:00:05.000Z'),
      revokedAt: null,
    });
    const expectation = { by: 'gm:Velitelaaaaaaaa', reason: 'E2E test M4.12', days: 1, atMs: at };
    expect(cliBanProblems(view, expectation)).toEqual([]);
    expect(
      cliBanProblems(
        parseSanctions(sanctionsJson(null, [{ ...banRow, revokedAt: banRow.createdAt }])),
        expectation,
      ),
    ).toEqual([
      'status.bannedUntil null, expected about 2026-12-23T10:00:00.000Z',
      'no active ban by gm:Velitelaaaaaaaa (ban/gm:Velitelaaaaaaaa)',
    ]);
    expect(
      cliBanProblems(
        parseSanctions(
          sanctionsJson('2027-12-23T10:00:00.000Z', [
            { ...banRow, reason: 'jiny', expiresAt: null },
          ]),
        ),
        expectation,
      ),
    ).toEqual([
      'ban reason jiny, expected E2E test M4.12',
      'ban ends never, expected about 2026-12-23T10:00:00.000Z',
    ]);
    expect(() => parseSanctions('{"entries": []}')).toThrow(/with sanctions/);
  });

  it('parseReportStatus reads id and status', () => {
    expect(
      parseReportStatus(`> reports show\n${JSON.stringify({ id: REPORT_ID, status: 'seen' })}\n`),
    ).toEqual({ id: REPORT_ID, status: 'seen' });
    expect(() => parseReportStatus('{"id": 1}')).toThrow(/id and status/);
  });
});

describe('super mode helpers (M4.15)', () => {
  it('measures a speed from two samples', () => {
    expect(measuredSpeed({ x: 0, z: 0, atMs: 0 }, { x: 9, z: 12, atMs: 1000 })).toBe(15);
    expect(measuredSpeed({ x: 0, z: 0, atMs: 5 }, { x: 9, z: 12, atMs: 5 })).toBe(0);
  });

  it('compares the audit rows of one staff member in chronological order', () => {
    const row = (params: Record<string, unknown>, rest: Record<string, unknown> = {}) => ({
      actorLabel: 'gm:Sprava',
      command: 'super_mode',
      result: 'ok',
      applied: true,
      params,
      ...rest,
    });
    const rows = [
      row({ speed: false, by: 'role_lost' }),
      row({ speed: true }, { actorLabel: 'gm:Jiny' }),
      row({ speed: true }),
    ];
    const expected = [{ speed: true }, { speed: false, by: 'role_lost' }];
    expect(superAuditProblems(rows, 'gm:Sprava', expected)).toEqual([]);
    expect(superAuditProblems(rows.slice(1), 'gm:Sprava', expected)).toEqual([
      '1 super_mode audit row(s), expected 2',
    ]);
    expect(superAuditProblems(rows, 'gm:Sprava', [{ speed: true }, { by: 'left' }])[0]).toContain(
      'by role_lost, expected left',
    );
    expect(
      superAuditProblems([row({ speed: true }, { applied: false })], 'gm:Sprava', [
        { speed: true },
      ])[0],
    ).toContain('not applied');
  });
});
