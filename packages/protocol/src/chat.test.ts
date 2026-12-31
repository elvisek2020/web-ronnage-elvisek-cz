/**
 * M4.7 chat wire contract (designer smoke tests; writer W1 extends them, docs/milestones/M4.7.md
 * §12.1).
 */
import { describe, expect, it } from 'vitest';
import {
  CHAT_LIMITS,
  CHAT_REJECT_REASONS,
  ERROR_CODES,
  CLIENT_MESSAGE_RATE_LIMITS,
  GM_COMMAND_NAMES,
  GM_REJECT_REASONS,
  GM_SUCCESS_KEYS,
  normalizePlainText,
  parseClientMessage,
  REPORT_CATEGORIES,
  SOCIAL_ACTIONS,
  SOCIAL_REJECT_REASONS,
  SOCIAL_SUCCESS_KEYS,
  SYSTEM_MESSAGE_KEYS,
} from './index';

describe('chat (protocol v7)', () => {
  it('accepts say, zone and whisper and normalises the text', () => {
    const say = parseClientMessage('chat', { channel: 'say', text: '  Cafe\u0301 ok  ' });
    expect(say.ok && say.data).toEqual({ channel: 'say', text: 'Café ok' });
    expect(parseClientMessage('chat', { channel: 'zone', text: 'ahoj' }).ok).toBe(true);
    const whisper = parseClientMessage('chat', { channel: 'whisper', to: ' Bořivoj ', text: 'hi' });
    expect(whisper.ok && whisper.data).toEqual({ channel: 'whisper', to: 'Bořivoj', text: 'hi' });
  });

  it('counts code points, not UTF-16 units', () => {
    const emoji = '😀'.repeat(CHAT_LIMITS.maxTextCodePoints);
    expect(parseClientMessage('chat', { channel: 'say', text: emoji }).ok).toBe(true);
    expect(parseClientMessage('chat', { channel: 'say', text: `${emoji}x` }).ok).toBe(false);
  });

  it.each([
    { channel: 'say', text: 'a\u202Eb' },
    { channel: 'say', text: 'tab\there' },
    { channel: 'whisper', text: 'no target' },
    { channel: 'whisper', to: 'Two Words', text: 'x' },
    { channel: 'say', to: 'Extra', text: 'x' },
  ])('rejects %j', (payload) => {
    const result = parseClientMessage('chat', payload);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toEqual(ERROR_CODES.invalid_message);
  });

  it('validates gm_command as a discriminated union', () => {
    expect(
      parseClientMessage('gm_command', { cmd: 'announce', text: 'Za 5 minut restart' }).ok,
    ).toBe(true);
    expect(
      parseClientMessage('gm_command', { cmd: 'mute', target: 'Bořivoj', minutes: 0 }).ok,
    ).toBe(false);
    expect(
      parseClientMessage('gm_command', {
        cmd: 'mute',
        target: 'Bořivoj',
        minutes: CHAT_LIMITS.maxMuteMinutes + 1,
      }).ok,
    ).toBe(false);
    expect(parseClientMessage('gm_command', { cmd: 'ban', target: 'Bořivoj' }).ok).toBe(false);
  });

  it('defines ban and kick codes and i18n keys for every reason', () => {
    expect(ERROR_CODES.banned).toEqual({ code: 4008, i18nKey: 'error.banned' });
    expect(ERROR_CODES.kicked).toEqual({ code: 4009, i18nKey: 'error.kicked' });
    for (const table of [CHAT_REJECT_REASONS, GM_REJECT_REASONS, SOCIAL_REJECT_REASONS]) {
      for (const { i18nKey } of Object.values(table)) expect(i18nKey).toMatch(/^[a-z_.]+$/);
    }
  });

  it('accepts every GM command with its own fields only', () => {
    const valid = [
      { cmd: 'kick', target: 'Bořivoj' },
      { cmd: 'kick', target: 'Bořivoj', reason: 'spam v zóně' },
      { cmd: 'mute', target: 'Bořivoj', minutes: 15 },
      { cmd: 'mute', target: 'Bořivoj', minutes: CHAT_LIMITS.maxMuteMinutes, reason: 'urážky' },
      { cmd: 'unmute', target: 'Bořivoj' },
      { cmd: 'announce', text: 'Restart za 5 minut' },
      { cmd: 'teleport_to', target: 'Bořivoj' },
      { cmd: 'summon', target: 'Bořivoj' },
      // M5
      { cmd: 'give', target: 'Bořivoj', itemId: 'item.oak_cudgel', qty: 1 },
      // M5.1
      { cmd: 'event_start', eventId: 'event.ashen_raid' },
      { cmd: 'event_stop' },
      { cmd: 'event_xp', factor: 2 },
      { cmd: 'event_xp', factor: null },
      // M4.19 (bots.ts)
      { cmd: 'bots_watch', on: true },
      { cmd: 'bots_reports' },
      { cmd: 'bots_life', on: false, count: 0, hours: null, regions: [], minutes: null },
      { cmd: 'bots_load_start', count: 50, minutes: 15 },
      { cmd: 'bots_stop', what: 'all' },
      { cmd: 'bots_reset' },
      { cmd: 'map_watch', on: true },
      { cmd: 'guests' },
      { cmd: 'guests', open: false },
      // U1 (accounts.ts)
      { cmd: 'accounts_list', kind: 'player', order: 'seen', offset: 0, limit: 25 },
      { cmd: 'account_show', account: '0b7e3c1a-4c55-4a5e-9d0e-6f1b2a3c4d5e' },
      { cmd: 'account_items', account: '0b7e3c1a-4c55-4a5e-9d0e-6f1b2a3c4d5e', place: 'shared' },
      { cmd: 'answer', answer: 'go', rank: 2 },
      // M4.10 (admin.ts)
      { cmd: 'who' },
      { cmd: 'maintenance_announce', inS: 600, reason: 'update' },
      { cmd: 'maintenance_announce', inS: 10 },
      { cmd: 'maintenance_cancel' },
      // M4.12 (admin-tools.ts)
      { cmd: 'ban', target: 'Bořivoj', days: 7, reason: 'podvádění' },
      { cmd: 'ban', target: 'Bořivoj', days: null, reason: 'opakované urážky' },
      { cmd: 'unban', target: 'Bořivoj' },
      { cmd: 'player_lookup', target: 'Bořivoj' },
      { cmd: 'bug_reports_list', status: 'new', limit: 25 },
      {
        cmd: 'bug_reports_list',
        status: 'all',
        before: '0b7e3c1a-4c55-4a5e-9d0e-6f1b2a3c4d5e',
        limit: 50,
      },
      { cmd: 'bug_report_show', id: '0b7e3c1a-4c55-4a5e-9d0e-6f1b2a3c4d5e' },
      { cmd: 'bug_report_mark', id: '0b7e3c1a-4c55-4a5e-9d0e-6f1b2a3c4d5e', status: 'resolved' },
      // M4.12 round 2.
      { cmd: 'announce_history' },
      { cmd: 'maintenance_history' },
      // M4.15.
      { cmd: 'super_mode', speed: true, oneHit: false },
      // M4.17.
      { cmd: 'travel', zoneId: 'zone.greenhollow', waystone: 'olsiny' },
    ];
    for (const payload of valid) expect(parseClientMessage('gm_command', payload).ok).toBe(true);
    expect(new Set(valid.map((v) => v.cmd))).toEqual(new Set(GM_COMMAND_NAMES));
    for (const payload of [
      { cmd: 'unmute', target: 'Bořivoj', minutes: 5 },
      { cmd: 'announce', text: 'x', target: 'Bořivoj' },
      { cmd: 'mute', target: 'Bořivoj', minutes: 1.5 },
      { cmd: 'kick', target: 'Bořivoj', reason: 'x'.repeat(CHAT_LIMITS.maxGmReasonCodePoints + 1) },
      { cmd: 'teleport_to', target: 'Bořivoj Druhý' },
      { cmd: 'summon' },
      { cmd: 'give', target: 'Bořivoj', itemId: 'item.oak_cudgel' },
      // M4.10: lead time bounds of the CLI, known reasons, no extra keys
      { cmd: 'maintenance_announce', inS: 9 },
      { cmd: 'maintenance_announce', inS: 24 * 3600 + 1 },
      { cmd: 'maintenance_announce', inS: 600, reason: 'party' },
      { cmd: 'who', target: 'Bořivoj' },
      // M4.12: the ban reason is required, days 1–3650 or null, inbox bounds
      { cmd: 'ban', target: 'Bořivoj', days: 7 },
      { cmd: 'ban', target: 'Bořivoj', reason: 'x' },
      { cmd: 'ban', target: 'Bořivoj', days: 0, reason: 'x' },
      { cmd: 'ban', target: 'Bořivoj', days: 3651, reason: 'x' },
      { cmd: 'ban', target: 'Bořivoj', days: 7, reason: '   ' },
      { cmd: 'bug_reports_list', status: 'open', limit: 25 },
      { cmd: 'bug_reports_list', status: 'new', limit: 51 },
      { cmd: 'bug_reports_list', status: 'new' },
      { cmd: 'bug_report_show', id: 'abcd1234' },
      { cmd: 'bug_report_mark', id: '0b7e3c1a-4c55-4a5e-9d0e-6f1b2a3c4d5e', status: 'all' },
    ]) {
      expect(parseClientMessage('gm_command', payload).ok).toBe(false);
    }
  });

  it('validates block, unblock and report payloads', () => {
    expect(parseClientMessage('block', { name: ' Bořivoj ' })).toEqual({
      ok: true,
      type: 'block',
      data: { name: 'Bořivoj' },
    });
    expect(parseClientMessage('unblock', { name: 'Bořivoj' }).ok).toBe(true);
    for (const name of ['', 'Jan2', 'a'.repeat(CHAT_LIMITS.maxNameLength + 1), 'Jan Novák']) {
      expect(parseClientMessage('block', { name }).ok).toBe(false);
    }
    expect(parseClientMessage('block', { name: 'Jan', extra: 1 }).ok).toBe(false);
    for (const category of REPORT_CATEGORIES) {
      expect(parseClientMessage('report_player', { name: 'Jan', category }).ok).toBe(true);
    }
    expect(
      parseClientMessage('report_player', { name: 'Jan', category: 'spam', note: '  kupuje  ' }),
    ).toEqual({
      ok: true,
      type: 'report_player',
      data: { name: 'Jan', category: 'spam', note: 'kupuje' },
    });
    expect(parseClientMessage('report_player', { name: 'Jan', category: 'rude' }).ok).toBe(false);
    expect(
      parseClientMessage('report_player', {
        name: 'Jan',
        category: 'spam',
        note: 'x'.repeat(CHAT_LIMITS.maxReportNoteCodePoints + 1),
      }).ok,
    ).toBe(false);
  });

  it('refuses empty, whitespace-only and newline texts', () => {
    for (const text of ['', '   ', 'a\nb', 'a\u0000b', 'x\u2066y']) {
      expect(parseClientMessage('chat', { channel: 'zone', text }).ok).toBe(false);
    }
  });

  it('drops invisible format characters but keeps emoji ZWJ sequences', () => {
    const text = (input: string) => {
      const result = parseClientMessage('chat', { channel: 'say', text: input });
      return result.ok && result.data.channel === 'say' ? result.data.text : null;
    };
    // Zero-width space, word joiner, soft hyphen, BOM, tag characters, LRM: gone.
    expect(text('ku\u200Brva')).toBe('kurva');
    expect(text('a\u2060b\u00ADc\uFEFFd\u200Ee')).toBe('abcde');
    expect(text('fla\u{E0067}g')).toBe('flag');
    // A joiner between letters is dropped, between pictographs it stays.
    expect(text('a\u200Db')).toBe('ab');
    const family = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}';
    expect(text(family)).toBe(family);
    const skin = '\u{1F44B}\u{1F3FD}\u200D\u2764\uFE0F';
    expect(text(skin)).toBe(skin);
    // Only invisible characters: empty after normalisation -> refused.
    expect(text('\u200B\u200B')).toBeNull();
    expect(normalizePlainText(' \u200Bahoj\u2060 ')).toBe('ahoj');
  });

  it('folds compatibility forms (NFKC) and cuts stacked combining marks', () => {
    expect(normalizePlainText('\uFF4B\uFF55\uFF52\uFF56\uFF41')).toBe('kurva');
    expect(normalizePlainText('example\uFF0Ecom')).toBe('example.com');
    expect(normalizePlainText('Cafe\u0301 Žluťoučký')).toBe('Café Žluťoučký');
    const zalgo = `a${'\u0301\u0300\u0302\u0303'.repeat(40)}b`;
    const cut = normalizePlainText(zalgo);
    expect([...cut]).toHaveLength(2 + CHAT_LIMITS.maxCombiningMarks);
    expect(parseClientMessage('chat', { channel: 'say', text: zalgo }).ok).toBe(true);
    // Keycap emoji (digit + VS16 + enclosing keycap) keep their two marks.
    expect(normalizePlainText('1\uFE0F\u20E3')).toBe('1\uFE0F\u20E3');
    // Line and paragraph separators are line breaks: refused like newlines.
    expect(parseClientMessage('chat', { channel: 'say', text: 'a\u2028b' }).ok).toBe(false);
  });

  it('rate-limits every new client message and keys every success and system message', () => {
    for (const type of ['chat', 'gm_command', 'block', 'unblock', 'report_player'] as const) {
      expect(CLIENT_MESSAGE_RATE_LIMITS[type]).toBeGreaterThan(0);
    }
    expect(Object.keys(GM_SUCCESS_KEYS).sort()).toEqual([...GM_COMMAND_NAMES].sort());
    expect(Object.keys(SOCIAL_SUCCESS_KEYS).sort()).toEqual([...SOCIAL_ACTIONS].sort());
    for (const key of [...Object.values(GM_SUCCESS_KEYS), ...Object.values(SOCIAL_SUCCESS_KEYS)]) {
      expect(key).toMatch(/^ui\.(gm|moderation)\.result\.[a-z_]+$/);
    }
    for (const key of Object.values(SYSTEM_MESSAGE_KEYS)) expect(key).toMatch(/^system\.[a-z_]+$/);
  });
});
