import { describe, expect, it } from 'vitest';
import type { GmWhoEntry } from '@ronnage/protocol';
import { TEST_ITEM_CATALOG } from '../inventory/item-catalog';
import { TEST_ADMIN_CATALOG } from './admin-catalog';
import {
  ADMIN_SEND_GAP_MS,
  ADMIN_TABS,
  AdminCommandQueue,
  AdminPendingResults,
  announceText,
  invasionsOf,
  isLowerRole,
  isQuietCommand,
  isStaffRole,
  maintenanceAllowed,
  maintenanceLeadS,
  parseGiveQty,
  parseMuteMinutes,
  parseXpFactor,
  pickerItems,
  rowActions,
  rowSlots,
  searchKey,
  sortWhoRows,
  toAdminGmResult,
  toGmWho,
  whoStatus,
} from './admin-model';

const entry = (patch: Partial<GmWhoEntry> = {}): GmWhoEntry => ({
  entityId: 5,
  name: 'Bořek',
  level: 4,
  classId: 'class.warden',
  areaKey: 'area.zone_test.meadow',
  role: 'player',
  mutedUntil: null,
  dead: false,
  ...patch,
});

describe('admin menu visibility', () => {
  it('staff only; maintenance only for admins', () => {
    expect(isStaffRole('player')).toBe(false);
    expect(isStaffRole('gm')).toBe(true);
    expect(isStaffRole('admin')).toBe(true);
    expect(isStaffRole(null)).toBe(false);
    expect(maintenanceAllowed('gm')).toBe(false);
    expect(maintenanceAllowed('admin')).toBe(true);
  });
});

describe('gm_who guard and rows', () => {
  it('keeps valid rows, drops malformed ones, refuses a malformed message', () => {
    const parsed = toGmWho({
      zoneId: 'zone.test',
      total: 3,
      truncated: false,
      players: [entry(), { ...entry(), role: 'king' }, entry({ name: 'Ája', areaKey: null })],
    });
    expect(parsed?.players.map((p) => p.name)).toEqual(['Bořek', 'Ája']);
    expect(toGmWho({ zoneId: 'z', total: -1, truncated: false, players: [] })).toBeNull();
    expect(toGmWho(null)).toBeNull();
  });

  it('sorts by name like the server (Czech, case-insensitive)', () => {
    const rows = sortWhoRows([
      entry({ name: 'čára' }),
      entry({ name: 'Cyril' }),
      entry({ name: 'adam' }),
    ]);
    expect(rows.map((r) => r.name)).toEqual(['adam', 'Cyril', 'čára']);
  });

  it('status: dead, muted until, muted permanently, ok', () => {
    expect(whoStatus(entry({ dead: true }), 0)).toEqual({ key: 'ui.admin.status_dead' });
    expect(whoStatus(entry({ mutedUntil: 0 }), 0)).toEqual({
      key: 'ui.admin.status_muted_permanent',
    });
    expect(whoStatus(entry({ mutedUntil: 5000 }), 1000)).toEqual({
      key: 'ui.admin.history.status_muted',
      params: { at: 5000 },
    });
    expect(whoStatus(entry({ mutedUntil: 500 }), 1000)).toEqual({ key: 'ui.admin.status_ok' });
  });

  it('row actions per viewer role, own row and mute state (M4.12: summon lower only, ban)', () => {
    const gm = { role: 'gm' as const, ownName: 'Strážce' };
    expect(rowActions(entry(), gm, 0)).toEqual([
      'teleport_to',
      'summon',
      'mute',
      'kick',
      'ban',
      'give',
    ]);
    expect(rowActions(entry({ mutedUntil: 0 }), gm, 0)).toEqual([
      'teleport_to',
      'summon',
      'unmute',
      'kick',
      'ban',
      'give',
    ]);
    // An expired mute offers the mute again.
    expect(rowActions(entry({ mutedUntil: 500 }), gm, 1000)).toContain('mute');
    // Same or higher role: no sanctions and no summon (the server would answer `protected`).
    expect(rowActions(entry({ role: 'gm' }), gm, 0)).toEqual(['teleport_to', 'give']);
    expect(rowActions(entry({ role: 'admin' }), gm, 0)).toEqual(['teleport_to', 'give']);
    expect(rowActions(entry({ role: 'gm' }), { ...gm, role: 'admin' }, 0)).toEqual([
      'teleport_to',
      'summon',
      'mute',
      'kick',
      'ban',
      'give',
    ]);
    expect(rowActions(entry({ role: 'admin' }), { ...gm, role: 'admin' }, 0)).toEqual([
      'teleport_to',
      'give',
    ]);
    // Own row (case-insensitive): only give.
    expect(rowActions(entry({ name: 'strážce' }), gm, 0)).toEqual(['give']);
    expect(rowActions(entry(), { ...gm, role: 'player' }, 0)).toEqual([]);
    // „Dát předmět“ is always last.
    for (const role of ['player', 'gm', 'admin'] as const) {
      expect(rowActions(entry({ role }), { ...gm, role: 'admin' }, 0).at(-1)).toBe('give');
    }
  });

  it('fixed row slots (round 3): every row has the sanction slot and the three tool slots', () => {
    const gm = { role: 'gm' as const, ownName: 'Strážce' };
    const slots = (patch: Partial<GmWhoEntry>) => rowSlots(entry(patch), gm, 0);
    const player = slots({});
    expect(player.sanctions).toEqual({ kind: 'menu', actions: ['mute', 'kick', 'ban'] });
    expect(player.tools.map((s) => [s.action, s.enabled])).toEqual([
      ['teleport_to', true],
      ['summon', true],
      ['give', true],
    ]);
    expect(slots({ mutedUntil: 0 }).sanctions).toEqual({
      kind: 'menu',
      actions: ['unmute', 'kick', 'ban'],
    });
    const staff = slots({ role: 'gm' });
    expect(staff.sanctions).toEqual({ kind: 'protected' });
    expect(staff.tools).toEqual([
      { action: 'teleport_to', enabled: true },
      { action: 'summon', enabled: false, reasonKey: 'ui.admin.slots.summon_protected_hint' },
      { action: 'give', enabled: true },
    ]);
    const own = slots({ name: 'strážce', role: 'gm' });
    expect(own.sanctions).toEqual({ kind: 'own' });
    expect(own.tools.map((s) => [s.action, s.enabled, s.reasonKey ?? null])).toEqual([
      ['teleport_to', false, 'ui.admin.slots.own_hint'],
      ['summon', false, 'ui.admin.slots.own_hint'],
      ['give', true, null],
    ]);
  });

  it('tabs: players, bugs, announce, events, maintenance', () => {
    expect(ADMIN_TABS).toEqual(['players', 'bugs', 'announce', 'events', 'maintenance']);
  });
});

describe('input parsing', () => {
  it('minutes → inS of maintenance_announce within the protocol bounds', () => {
    expect(maintenanceLeadS('10')).toBe(600);
    expect(maintenanceLeadS(' 1 ')).toBe(60);
    expect(maintenanceLeadS('1440')).toBe(86_400);
    expect(maintenanceLeadS('1441')).toBeNull();
    expect(maintenanceLeadS('0')).toBeNull();
    expect(maintenanceLeadS('2.5')).toBeNull();
    expect(maintenanceLeadS('abc')).toBeNull();
  });

  it('mute minutes, give quantity', () => {
    expect(parseMuteMinutes('15')).toBe(15);
    expect(parseMuteMinutes('10080')).toBe(10_080);
    expect(parseMuteMinutes('10081')).toBeNull();
    expect(parseGiveQty('999')).toBe(999);
    expect(parseGiveQty('1000')).toBeNull();
    expect(parseGiveQty('-1')).toBeNull();
  });

  it('XP factor: 1..max, one decimal, comma or point', () => {
    expect(parseXpFactor('2', 3)).toBe(2);
    expect(parseXpFactor('1,5', 3)).toBe(1.5);
    expect(parseXpFactor('2.5', 3)).toBe(2.5);
    expect(parseXpFactor('3.1', 3)).toBeNull();
    expect(parseXpFactor('0.5', 3)).toBeNull();
    expect(parseXpFactor('1.25', 3)).toBeNull();
    expect(parseXpFactor('2', null)).toBeNull();
  });

  it('announce text as the server checks it', () => {
    expect(announceText('  Restart za chvíli  ')).toBe('Restart za chvíli');
    expect(announceText('')).toBeNull();
    expect(announceText('a\nb')).toBeNull();
    expect(announceText('x'.repeat(201))).toBeNull();
  });
});

describe('item picker and events', () => {
  const t = (key: string) => key.replace(/^item\.test_/, '').replace(/\.name$/, '');

  it('lists items and the currency, filtered without diacritics, sorted by name', () => {
    expect(pickerItems(TEST_ITEM_CATALOG, '', t).map((i) => i.id)).toEqual([
      'item.test_cap',
      'item.test_club',
      'currency.gold',
      'item.test_draught',
    ]);
    expect(pickerItems(TEST_ITEM_CATALOG, 'DRAU', t).map((i) => i.id)).toEqual([
      'item.test_draught',
    ]);
    expect(pickerItems(TEST_ITEM_CATALOG, 'item.test_c', t)).toHaveLength(2);
    expect(pickerItems(null, '', t)).toEqual([]);
    expect(searchKey('Léčivý LEKTVAR')).toBe('lecivy lektvar');
  });

  it('invasions come from the admin catalog', () => {
    expect(invasionsOf(TEST_ADMIN_CATALOG).map((i) => i.id)).toEqual(['event.test_raid']);
    expect(invasionsOf(null)).toEqual([]);
  });
});

describe('command queue and pending results', () => {
  it('sends at most one command per gap and merges waiting who requests', () => {
    const queue = new AdminCommandQueue();
    queue.enqueue({ cmd: 'who' });
    queue.enqueue({ cmd: 'who' });
    queue.enqueue({ cmd: 'unmute', target: 'Bořek' });
    expect(queue.size).toBe(2);
    expect(queue.next(0)).toEqual({ cmd: 'who' });
    expect(queue.next(100)).toBeNull();
    expect(queue.nextDueInMs(100)).toBe(ADMIN_SEND_GAP_MS - 100);
    expect(queue.next(ADMIN_SEND_GAP_MS)).toEqual({ cmd: 'unmute', target: 'Bořek' });
    expect(queue.nextDueInMs(ADMIN_SEND_GAP_MS)).toBeNull();
  });

  it('merges identical read-only questions only', () => {
    const queue = new AdminCommandQueue();
    queue.enqueue({ cmd: 'player_lookup', target: 'Kvido' });
    queue.enqueue({ cmd: 'player_lookup', target: 'Kvido' });
    queue.enqueue({ cmd: 'player_lookup', target: 'Ája' });
    queue.enqueue({ cmd: 'bug_reports_list', status: 'new', limit: 25 });
    queue.enqueue({ cmd: 'bug_reports_list', status: 'new', limit: 25 });
    queue.enqueue({ cmd: 'unmute', target: 'Kvido' });
    queue.enqueue({ cmd: 'unmute', target: 'Kvido' });
    expect(queue.size).toBe(5);
  });

  it('hands back the payload of the answered command', () => {
    const pending = new AdminPendingResults(1000);
    const id = '0b8e2f8e-6a52-4f6e-9a8d-3e1f6c0d2a11';
    pending.sent('bug_report_show', 0, { cmd: 'bug_report_show', id });
    pending.sent('who', 0);
    expect(pending.take({ cmd: 'bug_report_show' }, 10)).toEqual({
      payload: { cmd: 'bug_report_show', id },
    });
    expect(pending.take({ cmd: 'who' }, 10)).toEqual({ payload: null });
    expect(pending.take({ cmd: 'who' }, 10)).toBeNull();
  });

  it('only changing commands count as „waiting“ for the result line', () => {
    const pending = new AdminPendingResults(1000);
    const queue = new AdminCommandQueue();
    pending.sent('who', 0);
    queue.enqueue({ cmd: 'bug_reports_list', status: 'new', limit: 25 });
    expect(pending.waitingForChange(0)).toBe(false);
    expect(queue.hasChange()).toBe(false);
    pending.sent('ban', 0);
    queue.enqueue({ cmd: 'unmute', target: 'Kvido' });
    expect(pending.waitingForChange(0)).toBe(true);
    expect(queue.hasChange()).toBe(true);
  });

  it('matches results to the panel’s commands in order and forgets stale ones', () => {
    const pending = new AdminPendingResults(1000);
    pending.sent('who', 0);
    pending.sent('mute', 10);
    expect(pending.resolve({ cmd: 'kick' }, 20)).toBe(false);
    expect(pending.resolve({ cmd: 'mute' }, 20)).toBe(true);
    expect(pending.waiting(20)).toBe(true);
    expect(pending.waiting(2000)).toBe(false);
    expect(pending.resolve({ cmd: 'who' }, 2000)).toBe(false);
  });
});

describe('M4.12 helpers', () => {
  it('rank rule: only a lower role', () => {
    expect(isLowerRole('player', 'gm')).toBe(true);
    expect(isLowerRole('gm', 'gm')).toBe(false);
    expect(isLowerRole('gm', 'admin')).toBe(true);
    expect(isLowerRole('admin', 'admin')).toBe(false);
  });

  it('quiet commands are the read-only panel commands', () => {
    expect(
      ['who', 'player_lookup', 'bug_reports_list', 'bug_report_show'].every(isQuietCommand),
    ).toBe(true);
    for (const cmd of ['ban', 'unban', 'mute', 'bug_report_mark', 'announce']) {
      expect(isQuietCommand(cmd)).toBe(false);
    }
  });

  it('keeps the permanent ban key, refuses other alternative keys', () => {
    expect(
      toAdminGmResult({
        cmd: 'ban',
        ok: true,
        i18nKey: 'ui.gm.result.banned_permanent',
        params: { name: 'Kvido' },
      }),
    ).toEqual({
      cmd: 'ban',
      ok: true,
      i18nKey: 'ui.gm.result.banned_permanent',
      params: { name: 'Kvido' },
    });
    expect(toAdminGmResult({ cmd: 'ban', ok: true, params: { name: 'K', days: 1 } })?.i18nKey).toBe(
      'ui.gm.result.banned',
    );
    expect(
      toAdminGmResult({ cmd: 'unban', ok: true, i18nKey: 'ui.gm.result.banned_permanent' })
        ?.i18nKey,
    ).toBe('ui.gm.result.unbanned');
    expect(toAdminGmResult({ cmd: 'ban', ok: false, reason: 'protected' })?.i18nKey).toBe(
      'ui.gm.result.protected',
    );
    expect(toAdminGmResult(null)).toBeNull();
  });
});
