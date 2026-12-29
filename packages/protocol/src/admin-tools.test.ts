import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  ADMIN_GM_BAN_PERMANENT_KEY,
  ADMIN_QUIET_GM_COMMANDS,
  ADMIN_TOOLS_GM_COMMAND_NAMES,
  ADMIN_TOOLS_GM_REJECT_REASONS,
  ADMIN_TOOLS_GM_SUCCESS_KEYS,
  ADMIN_TOOLS_LIMITS,
  ADMIN_TOOLS_PROTOCOL_I18N_KEYS,
  GM_BUG_REPORT_FILTERS,
  GM_BUG_REPORT_STATUSES,
  type GmBugReportCategory,
  type GmBugReportMessage,
  type GmBugReportView,
  type GmBugReportsMessage,
  type GmClientErrorEntry,
  type GmMaintenanceReason,
  type GmPlayerMessage,
  type GmToolsRole,
} from './admin-tools';
import {
  BUG_REPORT_CATEGORIES,
  BUG_REPORT_LIMITS,
  type BugReportCategory,
  type BugReportView,
  type ClientErrorEntry,
} from './bug-report';
import {
  ADMIN_TOOLS_GM_COMMAND_SCHEMAS,
  type AccountRole,
  CHAT_LIMITS,
  GM_COMMAND_NAMES,
  GM_REJECT_REASONS,
  GM_SUCCESS_KEYS,
  GmCommandSchema,
} from './chat';
import { CLIENT_MESSAGE_RATE_LIMITS } from './client-messages';
import type { MaintenanceReason } from './maintenance';
import { parseClientMessage } from './parse';
import type { ServerMessages } from './server-messages';
import {
  SUPER_MODE_GM_COMMAND_NAMES,
  SUPER_MODE_GM_COMMAND_SCHEMAS,
  SUPER_MODE_GM_REJECT_REASONS,
  SUPER_MODE_GM_SUCCESS_KEYS,
} from './super-mode';
import {
  GM_TRAVEL_COMMAND_NAMES,
  GM_TRAVEL_COMMAND_SCHEMAS,
  GM_TRAVEL_REJECT_REASONS,
  GM_TRAVEL_SUCCESS_KEYS,
} from './gm-travel';

const ID = '0b9d6f2e-1c3a-4e5f-8a7b-9c0d1e2f3a4b';

/**
 * M4.12 (docs/milestones/M4.12.md §3, ADR 0045) – designer skeleton. W1 extends it (shapes, bounds,
 * message samples); the type equalities below guard the copies that break the import cycle.
 */
describe('admin tools (M4.12)', () => {
  it('keeps the spelled-out types equal to their originals', () => {
    expectTypeOf<GmBugReportCategory>().toEqualTypeOf<BugReportCategory>();
    expectTypeOf<GmClientErrorEntry>().toEqualTypeOf<ClientErrorEntry>();
    expectTypeOf<GmBugReportView>().toEqualTypeOf<BugReportView>();
    expectTypeOf<GmToolsRole>().toEqualTypeOf<AccountRole>();
    expectTypeOf<GmMaintenanceReason>().toEqualTypeOf<MaintenanceReason>();
    expect(BUG_REPORT_CATEGORIES.length).toBe(7);
  });

  it('sits right before the M4.15 and M4.17 tail of the GM lists', () => {
    // M4.15 (super-mode.ts) and M4.17 (gm-travel.ts) append after the M4.12 ones.
    const before = <T>(all: readonly T[], own: readonly unknown[], tail: readonly unknown[]) =>
      all.slice(-own.length - tail.length, -tail.length);
    expect(
      before(GM_COMMAND_NAMES, ADMIN_TOOLS_GM_COMMAND_NAMES, [
        ...SUPER_MODE_GM_COMMAND_NAMES,
        ...GM_TRAVEL_COMMAND_NAMES,
      ]),
    ).toEqual([...ADMIN_TOOLS_GM_COMMAND_NAMES]);
    expect(
      before(GmCommandSchema.options, ADMIN_TOOLS_GM_COMMAND_SCHEMAS, [
        ...SUPER_MODE_GM_COMMAND_SCHEMAS,
        ...GM_TRAVEL_COMMAND_SCHEMAS,
      ]),
    ).toEqual([...ADMIN_TOOLS_GM_COMMAND_SCHEMAS]);
    const reasons = Object.keys(ADMIN_TOOLS_GM_REJECT_REASONS);
    expect(
      before(
        Object.keys(GM_REJECT_REASONS),
        reasons,
        Object.keys({ ...SUPER_MODE_GM_REJECT_REASONS, ...GM_TRAVEL_REJECT_REASONS }),
      ),
    ).toEqual(reasons);
    const keys = Object.keys(ADMIN_TOOLS_GM_SUCCESS_KEYS);
    expect(
      before(
        Object.keys(GM_SUCCESS_KEYS),
        keys,
        Object.keys({ ...SUPER_MODE_GM_SUCCESS_KEYS, ...GM_TRAVEL_SUCCESS_KEYS }),
      ),
    ).toEqual(keys);
  });

  it('lists only known commands as quiet', () => {
    for (const cmd of ADMIN_QUIET_GM_COMMANDS) {
      expect(GM_COMMAND_NAMES as readonly string[]).toContain(cmd);
    }
    expect(ADMIN_QUIET_GM_COMMANDS).not.toContain('ban');
  });
});

describe('admin tools GM command shapes (M4.12 §3.1)', () => {
  it('accepts every documented shape at its bounds', () => {
    const valid = [
      { cmd: 'ban', target: 'Zlobivec', days: 1, reason: 'Podvody' },
      { cmd: 'ban', target: 'Zlobivec', days: ADMIN_TOOLS_LIMITS.maxBanDays, reason: 'x' },
      { cmd: 'ban', target: 'Žluťoučký', days: null, reason: 'ř'.repeat(120) },
      { cmd: 'unban', target: 'Zlobivec' },
      { cmd: 'player_lookup', target: 'Zlobivec' },
      { cmd: 'ban', target: 'Zlobivec', days: 1, reason: 'Podvody', account: '5c1e9a00' },
      { cmd: 'unban', target: 'Zlobivec', account: '5c1e9a00' },
      { cmd: 'player_lookup', target: 'Zlobivec', account: '5c1e9a00' },
      { cmd: 'mute', target: 'Zlobivec', minutes: 5, account: '5c1e9a00' },
      { cmd: 'unmute', target: 'Zlobivec', account: '5c1e9a00' },
      ...GM_BUG_REPORT_FILTERS.map((status) => ({ cmd: 'bug_reports_list', status, limit: 1 })),
      {
        cmd: 'bug_reports_list',
        status: 'new',
        before: ID,
        limit: ADMIN_TOOLS_LIMITS.bugReportPageMax,
      },
      { cmd: 'bug_report_show', id: ID },
      ...GM_BUG_REPORT_STATUSES.map((status) => ({ cmd: 'bug_report_mark', id: ID, status })),
      { cmd: 'announce_history' },
      { cmd: 'maintenance_history' },
    ];
    for (const payload of valid) {
      expect(parseClientMessage('gm_command', payload)).toEqual({
        ok: true,
        type: 'gm_command',
        data: payload,
      });
    }
  });

  it('normalises the ban reason (NFKC) like other GM texts', () => {
    const result = parseClientMessage('gm_command', {
      cmd: 'ban',
      target: 'Zlobivec',
      days: 2,
      reason: 'ｆｕｌｌ',
    });
    expect(result).toMatchObject({ ok: true, data: { reason: 'full' } });
  });

  it.each([
    ['ban without a reason', { cmd: 'ban', target: 'Zlobivec', days: 1 }],
    ['ban with an empty reason', { cmd: 'ban', target: 'Zlobivec', days: 1, reason: '' }],
    [
      'ban with a reason over 120 code points',
      { cmd: 'ban', target: 'Zlobivec', days: 1, reason: 'x'.repeat(121) },
    ],
    ['ban for 0 days', { cmd: 'ban', target: 'Zlobivec', days: 0, reason: 'x' }],
    ['ban over the maximum', { cmd: 'ban', target: 'Zlobivec', days: 3651, reason: 'x' }],
    ['ban with a fraction of a day', { cmd: 'ban', target: 'Zlobivec', days: 1.5, reason: 'x' }],
    ['ban without days', { cmd: 'ban', target: 'Zlobivec', reason: 'x' }],
    ['ban of a name with digits', { cmd: 'ban', target: 'Hrac1', days: 1, reason: 'x' }],
    ['ban with an extra field', { cmd: 'ban', target: 'Zlobivec', days: 1, reason: 'x', x: 1 }],
    ['unban with a reason', { cmd: 'unban', target: 'Zlobivec', reason: 'x' }],
    ['lookup without a target', { cmd: 'player_lookup' }],
    [
      'lookup of a too long name',
      { cmd: 'player_lookup', target: 'a'.repeat(CHAT_LIMITS.maxNameLength + 1) },
    ],
    ['list with an unknown status', { cmd: 'bug_reports_list', status: 'open', limit: 5 }],
    ['list with limit 0', { cmd: 'bug_reports_list', status: 'all', limit: 0 }],
    ['list over the page maximum', { cmd: 'bug_reports_list', status: 'all', limit: 51 }],
    ['list without limit', { cmd: 'bug_reports_list', status: 'all' }],
    [
      'list with a non-uuid cursor',
      { cmd: 'bug_reports_list', status: 'all', limit: 5, before: 'abc' },
    ],
    ['show with a reference only', { cmd: 'bug_report_show', id: ID.slice(0, 8) }],
    ['mark to all', { cmd: 'bug_report_mark', id: ID, status: 'all' }],
    ['mark without a status', { cmd: 'bug_report_mark', id: ID }],
    ['announce history with a limit', { cmd: 'announce_history', limit: 50 }],
    ['maintenance history with a field', { cmd: 'maintenance_history', x: 1 }],
  ])('refuses %s', (_label, payload) => {
    expect(parseClientMessage('gm_command', payload).ok).toBe(false);
  });

  it('shares the gm_command rate limit (2/s)', () => {
    expect(CLIENT_MESSAGE_RATE_LIMITS.gm_command).toBe(2);
  });
});

describe('admin tools keys and messages (M4.12 §3.2–§3.4)', () => {
  it('keeps every new key in the ui.gm.result block', () => {
    for (const key of [
      ...Object.values(ADMIN_TOOLS_GM_SUCCESS_KEYS),
      ...Object.values(ADMIN_TOOLS_GM_REJECT_REASONS).map((r) => r.i18nKey),
      ...ADMIN_TOOLS_PROTOCOL_I18N_KEYS,
    ]) {
      expect(key).toMatch(/^ui\.gm\.result\.[a-z_]+$/);
    }
    expect(ADMIN_TOOLS_PROTOCOL_I18N_KEYS).toContain(ADMIN_GM_BAN_PERMANENT_KEY);
    for (const name of ADMIN_TOOLS_GM_COMMAND_NAMES) {
      expect(GM_SUCCESS_KEYS[name]).toBe(ADMIN_TOOLS_GM_SUCCESS_KEYS[name]);
    }
  });

  it('keeps a detail page far below 64 kB even in 4-byte UTF-8', () => {
    const maxCodePoints =
      BUG_REPORT_LIMITS.descriptionMaxLength +
      BUG_REPORT_LIMITS.maxClientErrors *
        (BUG_REPORT_LIMITS.clientErrorMessageMaxLength +
          BUG_REPORT_LIMITS.clientErrorSourceMaxLength) +
      BUG_REPORT_LIMITS.userAgentMaxLength;
    expect(maxCodePoints * 4).toBeLessThan(64 * 1024);
  });

  it('message samples type-check and contain no e-mail', () => {
    const player: GmPlayerMessage = {
      name: 'Zlobivec',
      level: 3,
      classId: 'class.warden',
      accountRef: 'abcdef12',
      role: 'player',
      online: false,
      own: false,
      bannedUntil: 0,
      mutedUntil: null,
      sanctions: [
        {
          kind: 'ban',
          createdAt: 1,
          expiresAt: null,
          revokedAt: null,
          by: 'gm:Strazce',
          reason: 'Podvody',
        },
      ],
    };
    const counts = { new: 1, seen: 0, resolved: 0 };
    const summary = {
      id: ID,
      ref: ID.slice(0, 8),
      createdAt: 1,
      status: 'new' as const,
      category: 'graphics' as const,
      characterName: null,
      accountRef: 'abcdef12',
      zoneId: null,
      clientVersion: '20261222.0000',
      errorCount: 0,
    };
    const page: GmBugReportsMessage = {
      status: 'all',
      before: null,
      reports: [{ ...summary, preview: 'Chyba' }],
      hasMore: false,
      counts,
    };
    const detail: GmBugReportMessage = {
      report: {
        ...summary,
        description: 'Chyba',
        serverVersion: '20261222.0000',
        statusChangedAt: null,
        position: { x: 1, z: 2 },
        viewport: null,
        userAgent: null,
        errors: [],
      },
      counts,
    };
    const messages: Pick<ServerMessages, 'gm_player' | 'gm_bug_reports' | 'gm_bug_report'> = {
      gm_player: player,
      gm_bug_reports: page,
      gm_bug_report: detail,
    };
    expect(JSON.stringify(messages)).not.toContain('@');
  });
});
