import { describe, expect, it } from 'vitest';
import {
  toBlockList,
  toChatMessage,
  toChatRejected,
  toChatStatus,
  toGmResult,
  toParams,
  toSocialResult,
  toSystemMessage,
} from './chat-net';

describe('toChatMessage', () => {
  const valid = {
    id: 12,
    channel: 'whisper',
    fromEntityId: 4,
    fromName: 'Borek',
    toName: 'Ája',
    staff: 'gm',
    text: 'ahoj',
    ts: 1_700_000_000_000,
  };

  it('accepts a full message and drops extra fields', () => {
    expect(toChatMessage({ ...valid, html: '<b>' })).toEqual(valid);
  });

  it('accepts the minimal shape', () => {
    expect(toChatMessage({ id: 1, channel: 'say', fromName: 'A', text: '', ts: 5 })).toEqual({
      id: 1,
      channel: 'say',
      fromName: 'A',
      text: '',
      ts: 5,
    });
  });

  it('rejects malformed messages', () => {
    expect(toChatMessage(null)).toBeNull();
    expect(toChatMessage({ ...valid, id: 1.5 })).toBeNull();
    expect(toChatMessage({ ...valid, channel: 'system' })).toBeNull();
    expect(toChatMessage({ ...valid, fromName: '' })).toBeNull();
    expect(toChatMessage({ ...valid, text: 5 })).toBeNull();
    expect(toChatMessage({ ...valid, text: 'x'.repeat(1001) })).toBeNull();
    expect(toChatMessage({ ...valid, ts: Number.NaN })).toBeNull();
    expect(toChatMessage({ ...valid, fromEntityId: -1 })).toBeNull();
    expect(toChatMessage({ ...valid, staff: 'player' })).toBeNull();
    expect(toChatMessage({ ...valid, toName: 7 })).toBeNull();
  });
});

describe('toChatRejected', () => {
  it('takes the i18n key from the protocol table', () => {
    expect(toChatRejected({ reason: 'link', i18nKey: 'evil.key' })).toEqual({
      reason: 'link',
      i18nKey: 'chat.rejected.link',
    });
    expect(toChatRejected({ reason: 'nonsense' })).toEqual({
      reason: 'invalid',
      i18nKey: 'error.invalid_message',
    });
  });

  it('keeps the permanent mute key, the params and a whole retry time', () => {
    expect(toChatRejected({ reason: 'muted', i18nKey: 'chat.rejected.muted_permanent' })).toEqual({
      reason: 'muted',
      i18nKey: 'chat.rejected.muted_permanent',
    });
    expect(
      toChatRejected({ reason: 'muted', i18nKey: 'chat.rejected.muted', params: { until: 99 } }),
    ).toEqual({ reason: 'muted', i18nKey: 'chat.rejected.muted', params: { until: 99 } });
    expect(
      toChatRejected({ reason: 'rate_limited', retryInS: 2.2, params: { seconds: 3 } }),
    ).toEqual({
      reason: 'rate_limited',
      i18nKey: 'chat.rejected.rate_limited',
      retryInS: 3,
      params: { seconds: 3 },
    });
    expect(toChatRejected({ reason: 'rate_limited', retryInS: -1 })).toEqual({
      reason: 'rate_limited',
      i18nKey: 'chat.rejected.rate_limited',
    });
    // G1: who cannot write, and who cannot answer; no other text from the wire.
    expect(toChatRejected({ reason: 'guest', i18nKey: 'evil.key' })).toEqual({
      reason: 'guest',
      i18nKey: 'chat.rejected.guest',
    });
    expect(
      toChatRejected({
        reason: 'guest',
        i18nKey: 'ui.guest.whisper',
        params: { name: 'HostTichýRys' },
      }),
    ).toEqual({ reason: 'guest', i18nKey: 'ui.guest.whisper', params: { name: 'HostTichýRys' } });
    expect(toChatRejected('x')).toBeNull();
  });
});

describe('toParams', () => {
  it('keeps plain values only, at most 8', () => {
    expect(toParams({ a: 'x', b: 2, c: null, d: { e: 1 }, f: Number.POSITIVE_INFINITY })).toEqual({
      a: 'x',
      b: 2,
    });
    const many = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`k${i}`, i]));
    expect(Object.keys(toParams(many) ?? {})).toHaveLength(8);
    expect(toParams({})).toBeUndefined();
    expect(toParams('x')).toBeUndefined();
    expect(toParams({ long: 'x'.repeat(1001) })).toBeUndefined();
  });
});

describe('toChatStatus', () => {
  it('accepts roles with a mute end, permanent (0) or none', () => {
    expect(toChatStatus({ role: 'gm', mutedUntil: null })).toEqual({
      role: 'gm',
      mutedUntil: null,
    });
    expect(toChatStatus({ role: 'player', mutedUntil: 0 })).toEqual({
      role: 'player',
      mutedUntil: 0,
    });
    expect(toChatStatus({ role: 'admin', mutedUntil: 1234 })).toEqual({
      role: 'admin',
      mutedUntil: 1234,
    });
  });

  it('rejects unknown roles and bad ends', () => {
    expect(toChatStatus({ role: 'god', mutedUntil: null })).toBeNull();
    expect(toChatStatus({ role: 'player' })).toBeNull();
    expect(toChatStatus({ role: 'player', mutedUntil: -5 })).toBeNull();
    expect(toChatStatus({ role: 'player', mutedUntil: '5' })).toBeNull();
  });
});

describe('toSystemMessage', () => {
  it('accepts dotted keys with plain params', () => {
    expect(
      toSystemMessage({ i18nKey: 'system.announce', params: { text: 'Restart', from: 'Gm' } }),
    ).toEqual({ i18nKey: 'system.announce', params: { text: 'Restart', from: 'Gm' } });
    expect(toSystemMessage({ i18nKey: 'system.welcome' })).toEqual({ i18nKey: 'system.welcome' });
  });

  it('rejects anything that is not an i18n key', () => {
    expect(toSystemMessage({ i18nKey: 'Hello there' })).toBeNull();
    expect(toSystemMessage({ i18nKey: 'single' })).toBeNull();
    expect(toSystemMessage({ i18nKey: 5 })).toBeNull();
    expect(toSystemMessage(null)).toBeNull();
  });
});

describe('toGmResult', () => {
  it('uses the success key of the command and the table key of a failure', () => {
    expect(
      toGmResult({ cmd: 'mute', ok: true, i18nKey: 'x', params: { name: 'B', minutes: 5 } }),
    ).toEqual({
      cmd: 'mute',
      ok: true,
      i18nKey: 'ui.gm.result.muted',
      params: { name: 'B', minutes: 5 },
    });
    expect(toGmResult({ cmd: 'kick', ok: false, reason: 'forbidden' })).toEqual({
      cmd: 'kick',
      ok: false,
      reason: 'forbidden',
      i18nKey: 'ui.gm.result.forbidden',
    });
    expect(toGmResult({ cmd: 'kick', ok: false, reason: '???' })).toEqual({
      cmd: 'kick',
      ok: false,
      reason: 'error',
      i18nKey: 'error.server_error',
    });
  });

  it('M5.1: allows only the xp-off key as the alternative success key of event_xp', () => {
    expect(
      toGmResult({ cmd: 'event_xp', ok: true, i18nKey: 'ui.gm.result.event_xp_off' })?.i18nKey,
    ).toBe('ui.gm.result.event_xp_off');
    expect(toGmResult({ cmd: 'event_xp', ok: true, i18nKey: 'x' })?.i18nKey).toBe(
      'ui.gm.result.event_xp_set',
    );
    expect(
      toGmResult({ cmd: 'event_start', ok: true, i18nKey: 'ui.gm.result.event_xp_off' })?.i18nKey,
    ).toBe('ui.gm.result.event_started');
    expect(toGmResult({ cmd: 'event_xp', ok: false, reason: 'invalid_factor' })?.i18nKey).toBe(
      'ui.gm.result.invalid_factor',
    );
  });

  it('M4.12: allows only the permanent-ban key as the alternative success key of ban', () => {
    expect(
      toGmResult({ cmd: 'ban', ok: true, i18nKey: 'ui.gm.result.banned_permanent' })?.i18nKey,
    ).toBe('ui.gm.result.banned_permanent');
    expect(toGmResult({ cmd: 'ban', ok: true, i18nKey: 'x' })?.i18nKey).toBe('ui.gm.result.banned');
    expect(
      toGmResult({ cmd: 'mute', ok: true, i18nKey: 'ui.gm.result.banned_permanent' })?.i18nKey,
    ).toBe('ui.gm.result.muted');
  });

  it('rejects unknown commands', () => {
    expect(toGmResult({ cmd: 'jail', ok: true })).toBeNull(); // 'ban' exists since M4.12
    expect(toGmResult({ cmd: 'kick', ok: 'yes' })).toBeNull();
  });
});

describe('toBlockList', () => {
  it('keeps valid entries', () => {
    expect(
      toBlockList({
        entries: [{ name: 'Borek' }, { name: '' }, 'x', { name: 'Ája', id: 1 }],
        max: 100,
      }),
    ).toEqual({ entries: [{ name: 'Borek' }, { name: 'Ája' }], max: 100 });
  });

  it('rejects a missing list or max', () => {
    expect(toBlockList({ entries: 'x', max: 100 })).toBeNull();
    expect(toBlockList({ entries: [], max: -1 })).toBeNull();
    expect(toBlockList({ entries: [] })).toBeNull();
  });
});

describe('toSocialResult', () => {
  it('uses the success key of the action and the table key of a failure', () => {
    expect(toSocialResult({ action: 'block', ok: true, params: { name: 'Borek' } })).toEqual({
      action: 'block',
      ok: true,
      i18nKey: 'ui.moderation.result.blocked',
      params: { name: 'Borek' },
    });
    expect(toSocialResult({ action: 'report', ok: false, reason: 'limit' })).toEqual({
      action: 'report',
      ok: false,
      reason: 'limit',
      i18nKey: 'ui.moderation.result.limit',
    });
    expect(toSocialResult({ action: 'unblock', ok: false })).toEqual({
      action: 'unblock',
      ok: false,
      reason: 'error',
      i18nKey: 'error.server_error',
    });
  });

  it('rejects unknown actions', () => {
    expect(toSocialResult({ action: 'friend', ok: true })).toBeNull();
  });
});
