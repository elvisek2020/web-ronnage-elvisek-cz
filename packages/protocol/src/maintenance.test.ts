import { describe, expect, it } from 'vitest';
import { ERROR_CODES } from './errors';
import { MetaResponseSchema } from './http';
import {
  MAINTENANCE_NOTICE_I18N_KEYS,
  MAINTENANCE_REASONS,
  maintenanceReasonKey,
  MaintenanceInfoSchema,
  parseServerNotice,
  SERVER_NOTICE_KEYS,
  ServerNoticeSchema,
} from './maintenance';

/** P1.2 (docs/milestones/P1.2.md §3): `server_notice`, 4010 and meta `maintenance`. */
describe('server_notice', () => {
  const SHUTDOWN = 1_900_000_000_000;

  it.each([
    [
      'scheduled (minutes)',
      {
        kind: 'scheduled',
        i18nKey: SERVER_NOTICE_KEYS.scheduledMinutes,
        params: { minutes: 10 },
        shutdownAt: SHUTDOWN,
        remainingMs: 600_000,
        reason: 'update',
      },
    ],
    [
      'scheduled (seconds, no reason)',
      {
        kind: 'scheduled',
        i18nKey: SERVER_NOTICE_KEYS.scheduledSeconds,
        params: { seconds: 5 },
        shutdownAt: SHUTDOWN,
        remainingMs: 4200,
      },
    ],
    ['cancelled', { kind: 'cancelled', i18nKey: SERVER_NOTICE_KEYS.cancelled }],
    [
      'closing',
      { kind: 'closing', i18nKey: SERVER_NOTICE_KEYS.closing, shutdownAt: SHUTDOWN, reason: 'fix' },
    ],
    ['restarting', { kind: 'restarting', i18nKey: SERVER_NOTICE_KEYS.restarting }],
  ])('accepts a %s notice', (_label, notice) => {
    expect(ServerNoticeSchema.parse(notice)).toEqual(notice);
    expect(parseServerNotice(notice)).toEqual(notice);
  });

  it.each([
    ['an unknown kind', { kind: 'reboot', i18nKey: SERVER_NOTICE_KEYS.restarting }],
    [
      'an extra key',
      { kind: 'cancelled', i18nKey: SERVER_NOTICE_KEYS.cancelled, text: 'Server spadne' },
    ],
    [
      'a negative remainingMs',
      { kind: 'scheduled', i18nKey: SERVER_NOTICE_KEYS.scheduledSeconds, remainingMs: -1 },
    ],
    [
      'a fractional shutdownAt',
      { kind: 'closing', i18nKey: SERVER_NOTICE_KEYS.closing, shutdownAt: 1.5 },
    ],
    ['an unknown reason', { kind: 'closing', i18nKey: SERVER_NOTICE_KEYS.closing, reason: 'fun' }],
    ['an empty key', { kind: 'cancelled', i18nKey: '' }],
    ['a missing key', { kind: 'cancelled' }],
    [
      'an object param',
      { kind: 'scheduled', i18nKey: SERVER_NOTICE_KEYS.scheduledMinutes, params: { minutes: {} } },
    ],
  ])('rejects %s', (_label, notice) => {
    expect(ServerNoticeSchema.safeParse(notice).success).toBe(false);
    expect(parseServerNotice(notice)).toBeNull();
  });

  it.each([null, undefined, 42, 'closing', [], {}])('parseServerNotice(%j) is null', (value) => {
    expect(parseServerNotice(value)).toBeNull();
  });

  it('lists every notice key and reason key as a required i18n key', () => {
    for (const key of Object.values(SERVER_NOTICE_KEYS)) {
      expect(MAINTENANCE_NOTICE_I18N_KEYS).toContain(key);
    }
    for (const reason of MAINTENANCE_REASONS) {
      expect(MAINTENANCE_NOTICE_I18N_KEYS).toContain(maintenanceReasonKey(reason));
    }
    expect(maintenanceReasonKey('database')).toBe('notice.maintenance.reason.database');
    expect(new Set(MAINTENANCE_NOTICE_I18N_KEYS).size).toBe(MAINTENANCE_NOTICE_I18N_KEYS.length);
  });

  it('has the transient maintenance error 4010', () => {
    expect(ERROR_CODES.maintenance).toEqual({ code: 4010, i18nKey: 'error.maintenance' });
  });
});

describe('meta maintenance', () => {
  const meta = {
    serverVersion: '20261221.0000',
    protocolVersion: 9,
    classes: [],
    character: { maxPerAccount: 3, nameMinLength: 3, nameMaxLength: 16, reservedNames: [] },
    emailVerification: { required: true, resendCooldownS: 60, linkTtlS: 86_400 },
  };

  it('defaults to null when an older server omits it', () => {
    expect(MetaResponseSchema.parse(meta).maintenance).toBeNull();
  });

  it('carries an open window', () => {
    const maintenance = {
      shutdownAt: 1_900_000_000_000,
      remainingMs: 0,
      reason: null,
      closed: true,
    };
    expect(MetaResponseSchema.parse({ ...meta, maintenance }).maintenance).toEqual(maintenance);
  });

  it('rejects a negative remainingMs and an unknown reason', () => {
    const base = { shutdownAt: 1, remainingMs: 1, reason: 'update', closed: false };
    expect(MaintenanceInfoSchema.safeParse(base).success).toBe(true);
    expect(MaintenanceInfoSchema.safeParse({ ...base, remainingMs: -5 }).success).toBe(false);
    expect(MaintenanceInfoSchema.safeParse({ ...base, reason: 'party' }).success).toBe(false);
  });
});
