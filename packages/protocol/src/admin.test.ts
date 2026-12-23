import { describe, expect, it } from 'vitest';
import {
  ADMIN_GM_COMMAND_NAMES,
  ADMIN_GM_COMMAND_SCHEMAS,
  ADMIN_GM_REJECT_REASONS,
  ADMIN_GM_SUCCESS_KEYS,
  ADMIN_LIMITS,
  ADMIN_ONLY_GM_COMMANDS,
  type GmWhoEntry,
  type GmWhoMessage,
  type GmWhoRole,
} from './admin';
import { ADMIN_TOOLS_GM_COMMAND_NAMES, ADMIN_TOOLS_GM_REJECT_REASONS } from './admin-tools';
import {
  ACCOUNT_ROLES,
  type AccountRole,
  GM_COMMAND_NAMES,
  GM_REJECT_REASONS,
  GM_SUCCESS_KEYS,
  GmCommandSchema,
} from './chat';
import { ERROR_CODES } from './errors';
import { MAINTENANCE_LIMITS, MAINTENANCE_REASONS } from './maintenance';
import { parseClientMessage } from './parse';
import type { ServerMessages } from './server-messages';
import { GM_TRAVEL_COMMAND_NAMES, GM_TRAVEL_REJECT_REASONS } from './gm-travel';
import { SUPER_MODE_GM_COMMAND_NAMES, SUPER_MODE_GM_REJECT_REASONS } from './super-mode';

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

/** M4.10 (docs/milestones/M4.10.md §3.3, ADR 0037): admin menu GM commands and `gm_who` (v10). */
describe('admin GM commands', () => {
  it('accepts who, maintenance_announce and maintenance_cancel', () => {
    const valid = [
      { cmd: 'who' },
      { cmd: 'maintenance_announce', inS: MAINTENANCE_LIMITS.minLeadS },
      { cmd: 'maintenance_announce', inS: MAINTENANCE_LIMITS.maxLeadS, reason: 'hardware' },
      ...MAINTENANCE_REASONS.map((reason) => ({ cmd: 'maintenance_announce', inS: 600, reason })),
      { cmd: 'maintenance_cancel' },
    ];
    for (const payload of valid) {
      expect(parseClientMessage('gm_command', payload)).toEqual({
        ok: true,
        type: 'gm_command',
        data: payload,
      });
    }
  });

  it.each([
    ['who with a target', { cmd: 'who', target: 'Někdo' }],
    ['announce below the minimum lead', { cmd: 'maintenance_announce', inS: 9 }],
    ['announce above 24 h', { cmd: 'maintenance_announce', inS: 86_401 }],
    ['announce with a fraction', { cmd: 'maintenance_announce', inS: 60.5 }],
    ['announce without inS', { cmd: 'maintenance_announce' }],
    ['announce with an unknown reason', { cmd: 'maintenance_announce', inS: 60, reason: 'party' }],
    ['announce with free text', { cmd: 'maintenance_announce', inS: 60, text: 'hned' }],
    ['cancel with params', { cmd: 'maintenance_cancel', id: 'x' }],
    ['ban (CLI only)', { cmd: 'ban', target: 'Někdo', days: 1 }],
  ])('refuses %s', (_label, payload) => {
    const result = parseClientMessage('gm_command', payload);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toEqual(ERROR_CODES.invalid_message);
  });

  it('sits right before the M4.12 tail of the GM command lists', () => {
    // M4.12 (admin-tools.ts), M4.15 (super-mode.ts) and M4.17 (gm-travel.ts) append after the M4.10 ones.
    const tail =
      ADMIN_TOOLS_GM_COMMAND_NAMES.length +
      SUPER_MODE_GM_COMMAND_NAMES.length +
      GM_TRAVEL_COMMAND_NAMES.length;
    expect(GM_COMMAND_NAMES.slice(-ADMIN_GM_COMMAND_NAMES.length - tail, -tail)).toEqual([
      ...ADMIN_GM_COMMAND_NAMES,
    ]);
    expect(GmCommandSchema.options.slice(-ADMIN_GM_COMMAND_SCHEMAS.length - tail, -tail)).toEqual([
      ...ADMIN_GM_COMMAND_SCHEMAS,
    ]);
    const reasonTail =
      Object.keys(ADMIN_TOOLS_GM_REJECT_REASONS).length +
      Object.keys(SUPER_MODE_GM_REJECT_REASONS).length +
      Object.keys(GM_TRAVEL_REJECT_REASONS).length;
    expect(Object.keys(GM_REJECT_REASONS).slice(-4 - reasonTail, -reasonTail)).toEqual(
      Object.keys(ADMIN_GM_REJECT_REASONS),
    );
    expect(Object.keys(GM_SUCCESS_KEYS).slice(-3 - tail, -tail)).toEqual(
      Object.keys(ADMIN_GM_SUCCESS_KEYS),
    );
  });

  it('marks only the maintenance commands admin only', () => {
    expect([...ADMIN_ONLY_GM_COMMANDS].sort()).toEqual([
      'maintenance_announce',
      'maintenance_cancel',
    ]);
    for (const cmd of ADMIN_ONLY_GM_COMMANDS) expect(GM_COMMAND_NAMES).toContain(cmd);
  });

  it('has reject reasons and success keys in the ui.gm.result block', () => {
    expect(ADMIN_GM_REJECT_REASONS).toEqual({
      admin_only: { i18nKey: 'ui.gm.result.admin_only' },
      maintenance_open: { i18nKey: 'ui.gm.result.maintenance_open' },
      no_maintenance: { i18nKey: 'ui.gm.result.no_maintenance' },
      maintenance_disabled: { i18nKey: 'ui.gm.result.maintenance_disabled' },
    });
    expect(ADMIN_GM_SUCCESS_KEYS).toEqual({
      who: 'ui.gm.result.who',
      maintenance_announce: 'ui.gm.result.maintenance_announced',
      maintenance_cancel: 'ui.gm.result.maintenance_cancelled',
    });
    for (const [reason, value] of Object.entries(ADMIN_GM_REJECT_REASONS)) {
      expect(GM_REJECT_REASONS[reason as keyof typeof GM_REJECT_REASONS]).toEqual(value);
    }
    for (const cmd of ADMIN_GM_COMMAND_NAMES) {
      expect(GM_SUCCESS_KEYS[cmd]).toBe(ADMIN_GM_SUCCESS_KEYS[cmd]);
    }
  });
});

describe('gm_who', () => {
  it('uses exactly the account roles of chat.ts', () => {
    const rolesMatch: Same<GmWhoRole, AccountRole> = true;
    expect(rolesMatch).toBe(true);
    const roles: GmWhoRole[] = [...ACCOUNT_ROLES];
    expect(roles).toEqual(['player', 'gm', 'admin']);
  });

  it('is a server message of its own with the documented shape and limit', () => {
    const entry: GmWhoEntry = {
      entityId: 12,
      name: 'Zlatka',
      level: 3,
      classId: 'class.warden',
      areaKey: 'area.zone_x.town',
      role: 'player',
      mutedUntil: 0,
      dead: false,
    };
    const message: ServerMessages['gm_who'] = {
      zoneId: 'zone.x',
      total: 1,
      truncated: false,
      players: [entry],
    };
    const typed: GmWhoMessage = message;
    expect(typed.players[0]).toEqual(entry);
    expect(ADMIN_LIMITS.maxWhoEntries).toBe(200);
  });
});
