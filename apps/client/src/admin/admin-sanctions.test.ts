import { describe, expect, it } from 'vitest';
import type { GmPlayerMessage } from '@ronnage/protocol';
import { TEST_ADMIN_CATALOG } from './admin-catalog';
import {
  banConfirmEnabled,
  banMissing,
  kickMissing,
  muteMissing,
  banSummary,
  banDaysLabel,
  banDialogResult,
  banPresetsOf,
  durationLabel,
  initialMuteChoice,
  isBannedAt,
  lookupActions,
  lookupBanText,
  lookupMuteText,
  lookupName,
  muteDialogResult,
  mutePresetsOf,
  optionalReason,
  actorText,
  sanctionRow,
  sanctionState,
  toGmPlayer,
} from './admin-sanctions';

const player = (patch: Partial<GmPlayerMessage> = {}): GmPlayerMessage => ({
  name: 'Kvido',
  level: 7,
  classId: 'class.warden',
  accountRef: '5c1e9a00',
  role: 'player',
  online: true,
  own: false,
  bannedUntil: null,
  mutedUntil: null,
  sanctions: [],
  ...patch,
});

describe('gm_player guard', () => {
  it('keeps a valid message, drops malformed sanctions, caps the history', () => {
    const sanction = {
      kind: 'mute',
      createdAt: 1000,
      expiresAt: 2000,
      revokedAt: null,
      by: 'gm:Strazce',
      reason: 'spam',
    };
    const parsed = toGmPlayer({
      ...player(),
      sanctions: [
        sanction,
        { ...sanction, kind: 'jail' },
        ...Array.from({ length: 12 }, () => sanction),
      ],
    });
    expect(parsed?.name).toBe('Kvido');
    // 10 kept from the first 10 raw entries, one of them malformed.
    expect(parsed?.sanctions).toHaveLength(9);
    expect(parsed?.sanctions[0]).toEqual(sanction);
  });

  it('keeps the deleted flag and well-formed other accounts only', () => {
    expect(toGmPlayer(player())).not.toHaveProperty('otherAccounts');
    const parsed = toGmPlayer({
      ...player(),
      deleted: true,
      otherAccounts: ['aabbccdd', 'not-a-ref', 5],
    });
    expect(parsed).toMatchObject({ deleted: true, otherAccounts: ['aabbccdd'] });
  });

  it('refuses malformed messages', () => {
    expect(toGmPlayer(null)).toBeNull();
    expect(toGmPlayer({ ...player(), role: 'king' })).toBeNull();
    expect(toGmPlayer({ ...player(), accountRef: '5c1e9a00-full-uuid' })).toBeNull();
    expect(toGmPlayer({ ...player(), bannedUntil: -1 })).toBeNull();
    expect(toGmPlayer({ ...player(), online: 'yes' })).toBeNull();
    expect(toGmPlayer({ ...player(), sanctions: undefined })).toBeNull();
  });
});

describe('lookup card', () => {
  it('actions by the rank rule, own account and online state', () => {
    expect(lookupActions(player(), 'gm', 0)).toEqual(['mute', 'kick', 'ban']);
    expect(lookupActions(player({ online: false }), 'gm', 0)).toEqual(['mute', 'ban']);
    expect(lookupActions(player({ mutedUntil: 0, bannedUntil: 0 }), 'gm', 0)).toEqual([
      'unmute',
      'kick',
      'unban',
    ]);
    expect(lookupActions(player({ bannedUntil: 5000, online: false }), 'gm', 1000)).toEqual([
      'mute',
      'unban',
    ]);
    // An expired ban offers a new one.
    expect(lookupActions(player({ bannedUntil: 500 }), 'gm', 1000)).toContain('ban');
    expect(lookupActions(player({ own: true }), 'admin', 0)).toEqual([]);
    expect(lookupActions(player({ role: 'gm' }), 'gm', 0)).toEqual([]);
    expect(lookupActions(player({ role: 'gm' }), 'admin', 0)).toEqual(['mute', 'kick', 'ban']);
    expect(lookupActions(player({ role: 'admin' }), 'admin', 0)).toEqual([]);
    expect(lookupActions(player(), 'player', 0)).toEqual([]);
  });

  it('ban and mute lines', () => {
    expect(isBannedAt(0, 5)).toBe(true);
    expect(isBannedAt(null, 5)).toBe(false);
    expect(lookupBanText(0, 1)).toEqual({ key: 'ui.admin.lookup.banned_permanent' });
    expect(lookupBanText(9000, 1)).toEqual({ key: 'ui.admin.lookup.banned', params: { at: 9000 } });
    expect(lookupBanText(null, 1)).toEqual({ key: 'ui.admin.lookup.not_banned' });
    expect(lookupMuteText(0, 1)).toEqual({ key: 'ui.admin.lookup.muted_permanent' });
    expect(lookupMuteText(50, 10)).toEqual({ key: 'ui.admin.lookup.muted', params: { at: 50 } });
    expect(lookupMuteText(50, 100)).toEqual({ key: 'ui.admin.lookup.not_muted' });
  });

  it('history grid rows: kind, period with full dates, state, who, reason', () => {
    const ban = {
      kind: 'ban' as const,
      createdAt: 10,
      expiresAt: null,
      revokedAt: 20,
      by: 'cli',
      reason: null,
    };
    expect(sanctionRow(ban, 100)).toEqual({
      kind: 'ban',
      kindText: { key: 'ui.admin.lookup.kind_ban' },
      period: { key: 'ui.admin.history.period_open', params: { from: 10 } },
      state: 'revoked',
      stateText: { key: 'ui.admin.history.state_revoked', params: { at: 20 } },
      by: { key: 'ui.admin.history.by_cli' },
      reason: null,
    });
    const mute = { ...ban, kind: 'mute' as const, expiresAt: 30, revokedAt: null, by: 'gm:Ája' };
    expect(sanctionRow({ ...mute, reason: 'spam' }, 20)).toMatchObject({
      period: { key: 'ui.admin.history.period', params: { from: 10, until: 30 } },
      state: 'active',
      stateText: { key: 'ui.admin.history.state_active' },
      by: { key: 'ui.admin.history.by_gm', params: { name: 'Ája' } },
      reason: 'spam',
    });
    expect(sanctionState(mute, 30)).toBe('expired');
    expect(sanctionState({ ...mute, expiresAt: null }, 1e12)).toBe('active');
    expect(actorText('cli:ops')).toEqual({
      key: 'ui.admin.history.by_cli_operator',
      params: { operator: 'ops' },
    });
    expect(actorText('gm:')).toEqual({ key: 'ui.admin.history.by_other', params: { by: 'gm:' } });
    expect(actorText('jiné')).toEqual({ key: 'ui.admin.history.by_other', params: { by: 'jiné' } });
  });

  it('name validated like CharacterNameRefSchema', () => {
    expect(lookupName('  Kvido ')).toBe('Kvido');
    expect(lookupName('Bořivoj')).toBe('Bořivoj');
    expect(lookupName('')).toBeNull();
    expect(lookupName('Kvido2')).toBeNull();
    expect(lookupName('a'.repeat(33))).toBeNull();
  });
});

describe('durations and presets', () => {
  it('labels: days, hours, minutes', () => {
    expect(durationLabel(15)).toEqual({ key: 'ui.admin.duration.minutes', params: { count: 15 } });
    expect(durationLabel(60)).toEqual({ key: 'ui.admin.duration.hours', params: { count: 1 } });
    expect(durationLabel(1440)).toEqual({ key: 'ui.admin.duration.days', params: { count: 1 } });
    expect(durationLabel(10_080)).toEqual({ key: 'ui.admin.duration.days', params: { count: 7 } });
    expect(durationLabel(90)).toEqual({ key: 'ui.admin.duration.minutes', params: { count: 90 } });
    expect(durationLabel(120)).toEqual({ key: 'ui.admin.duration.hours', params: { count: 2 } });
    expect(banDaysLabel(3)).toEqual({ key: 'ui.admin.duration.days', params: { count: 3 } });
  });

  it('presets from the catalog, quick mute fallback, protocol bounds', () => {
    expect(mutePresetsOf(TEST_ADMIN_CATALOG, 15)).toEqual([15, 60, 1440, 10_080]);
    expect(mutePresetsOf({ mutePresetsMinutes: [] }, 15)).toEqual([15]);
    expect(mutePresetsOf(null, null)).toEqual([]);
    expect(mutePresetsOf({ mutePresetsMinutes: [0, 30, 99_999] }, null)).toEqual([30]);
    expect(banPresetsOf(TEST_ADMIN_CATALOG)).toEqual([1, 3, 7, 30]);
    expect(banPresetsOf({ banPresetsDays: [5, 4000] })).toEqual([5]);
    expect(banPresetsOf(null)).toEqual([]);
  });
});

describe('dialog validation', () => {
  it('mute: first preset preselected, custom bounds, optional reason', () => {
    expect(initialMuteChoice([15, 60])).toEqual({ kind: 'preset', minutes: 15 });
    expect(initialMuteChoice([])).toEqual({ kind: 'custom' });
    expect(muteDialogResult({ kind: 'preset', minutes: 60 }, '', '  ')).toEqual({
      ok: true,
      minutes: 60,
    });
    expect(muteDialogResult({ kind: 'custom' }, '90', 'spam')).toEqual({
      ok: true,
      minutes: 90,
      reason: 'spam',
    });
    expect(muteDialogResult({ kind: 'custom' }, '0', '')).toEqual({ ok: false, error: 'custom' });
    expect(muteDialogResult({ kind: 'custom' }, '10081', '')).toEqual({
      ok: false,
      error: 'custom',
    });
    expect(muteDialogResult({ kind: 'preset', minutes: 15 }, '', 'x'.repeat(121))).toEqual({
      ok: false,
      error: 'reason_invalid',
    });
  });

  it('ban: no default duration, custom bounds, required reason', () => {
    expect(banConfirmEnabled(null)).toBe(false);
    // A permanent ban needs the second step (acknowledgement).
    expect(banConfirmEnabled({ kind: 'permanent' })).toBe(false);
    expect(banConfirmEnabled({ kind: 'permanent' }, true)).toBe(true);
    expect(banConfirmEnabled({ kind: 'days', days: 7 })).toBe(true);
    const day = 24 * 60 * 60 * 1000;
    expect(banSummary(null, '', 'Kvido', 0)).toBeNull();
    expect(banSummary({ kind: 'days', days: 7 }, '', 'Kvido', 1000)).toEqual({
      key: 'ui.admin.ban.summary_until',
      params: { name: 'Kvido', at: 1000 + 7 * day },
    });
    expect(banSummary({ kind: 'custom' }, '3', 'Kvido', 0)?.params?.at).toBe(3 * day);
    expect(banSummary({ kind: 'custom' }, 'x', 'Kvido', 0)).toBeNull();
    expect(banSummary({ kind: 'permanent' }, '', 'Kvido', 0)).toEqual({
      key: 'ui.admin.ban.summary_permanent',
      params: { name: 'Kvido' },
    });
    expect(banDialogResult(null, '', 'spam')).toEqual({ ok: false, error: 'duration' });
    expect(banDialogResult({ kind: 'days', days: 7 }, '', '')).toEqual({
      ok: false,
      error: 'reason',
    });
    expect(banDialogResult({ kind: 'days', days: 7 }, '', '  podvod  ')).toEqual({
      ok: true,
      days: 7,
      reason: 'podvod',
    });
    expect(banDialogResult({ kind: 'permanent' }, '', 'podvod')).toEqual({
      ok: true,
      days: null,
      reason: 'podvod',
    });
    expect(banDialogResult({ kind: 'custom' }, '3650', 'x')).toEqual({
      ok: true,
      days: 3650,
      reason: 'x',
    });
    expect(banDialogResult({ kind: 'custom' }, '3651', 'x')).toEqual({
      ok: false,
      error: 'custom',
    });
    expect(banDialogResult({ kind: 'custom' }, '', 'x')).toEqual({ ok: false, error: 'custom' });
    expect(banDialogResult({ kind: 'days', days: 1 }, '', 'x'.repeat(121))).toEqual({
      ok: false,
      error: 'reason_invalid',
    });
  });

  it('optional reason: empty = none, normalised, too long refused', () => {
    expect(optionalReason('')).toEqual({ ok: true });
    expect(optionalReason(' spam ')).toEqual({ ok: true, reason: 'spam' });
    expect(optionalReason('x'.repeat(121))).toEqual({ ok: false });
  });

  it('round 3: the dialogs say what keeps the confirm disabled', () => {
    expect(banMissing(null, '', 'spam', false)).toEqual({ key: 'ui.admin.ban.duration_required' });
    expect(banMissing({ kind: 'days', days: 7 }, '', '  ', false)).toEqual({
      key: 'ui.admin.ban.reason_required',
    });
    expect(banMissing({ kind: 'custom' }, '0', 'spam', false)).toEqual({
      key: 'ui.admin.invalid_number',
      params: { min: 1, max: 3650 },
    });
    expect(banMissing({ kind: 'permanent' }, '', 'spam', false)).toEqual({
      key: 'ui.admin.confirm_needs.permanent_ack',
    });
    expect(banMissing({ kind: 'permanent' }, '', 'spam', true)).toBeNull();
    expect(banMissing({ kind: 'days', days: 7 }, '', 'spam', false)).toBeNull();
    expect(muteMissing({ kind: 'preset', minutes: 15 }, '', '')).toBeNull();
    expect(muteMissing({ kind: 'custom' }, '', '')?.key).toBe('ui.admin.invalid_number');
    expect(kickMissing('')).toBeNull();
    expect(kickMissing('x'.repeat(121))?.key).toBe('ui.admin.ban.reason_invalid');
  });
});
