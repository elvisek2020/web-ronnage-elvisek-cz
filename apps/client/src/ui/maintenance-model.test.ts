/// <reference types="node" />
import { readFileSync } from 'node:fs';
import {
  MAINTENANCE_NOTICE_I18N_KEYS,
  SERVER_NOTICE_KEYS,
  type ServerNoticeMessage,
} from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import { createTranslator } from '../i18n/translator';
import {
  EMPTY_NOTICE_CHAT,
  HIDDEN_BANNER,
  MAINTENANCE_UI_KEYS,
  NoticeChat,
  bannerAfterNotice,
  bannerTicks,
  bannerView,
  chatLinesForNotice,
  countdownOf,
  maintenanceNoteOf,
  noticeTextOf,
  retryAtOf,
  retryText,
  type BannerState,
  type MaintenanceText,
  type NoticeChatState,
} from './maintenance-model';

/**
 * Scalars of content/i18n/cs.yaml by flattened key (nested maps by indentation, dotted top-level
 * blocks prefix their children; single-quoted values unquoted). Enough for the maintenance block.
 */
function catalog(): Record<string, string> {
  const source = readFileSync(new URL('../../../../content/i18n/cs.yaml', import.meta.url), 'utf8');
  const out: Record<string, string> = {};
  const stack: Array<{ indent: number; key: string }> = [];
  for (const line of source.split('\n')) {
    const match = /^(\s*)([A-Za-z0-9_.]+):(.*)$/.exec(line);
    if (!match || line.trimStart().startsWith('#')) continue;
    const indent = match[1]?.length ?? 0;
    while (stack.length > 0 && (stack.at(-1)?.indent ?? 0) >= indent) stack.pop();
    const parent = stack.at(-1)?.key;
    const path = parent ? `${parent}.${match[2] ?? ''}` : (match[2] ?? '');
    const raw = (match[3] ?? '').trim();
    if (raw === '') {
      stack.push({ indent, key: path });
      continue;
    }
    out[path] =
      raw.startsWith("'") && raw.endsWith("'") ? raw.slice(1, -1).replaceAll("''", "'") : raw;
  }
  return out;
}

function requiredKeys(): string[] {
  const source = readFileSync(
    new URL('../../../../tools/content-build/src/maintenance-i18n-keys.ts', import.meta.url),
    'utf8',
  );
  return [...source.matchAll(/'(ui\.maintenance\.[a-z_]+)'/g)].map((match) => match[1] ?? '');
}

const t = createTranslator('cs', catalog());
const text = (value: MaintenanceText | null) => (value ? t(value.key, value.params) : null);

const T = 10_000_000;
const scheduled = (remainingMs: number, extra: Partial<ServerNoticeMessage> = {}) =>
  ({
    kind: 'scheduled',
    i18nKey:
      remainingMs >= 60_000
        ? SERVER_NOTICE_KEYS.scheduledMinutes
        : SERVER_NOTICE_KEYS.scheduledSeconds,
    params:
      remainingMs >= 60_000
        ? { minutes: Math.ceil(remainingMs / 60_000) }
        : { seconds: Math.max(1, Math.ceil(remainingMs / 1000)) },
    shutdownAt: T,
    remainingMs,
    ...extra,
  }) satisfies ServerNoticeMessage;
const CANCELLED: ServerNoticeMessage = { kind: 'cancelled', i18nKey: SERVER_NOTICE_KEYS.cancelled };
const CLOSING: ServerNoticeMessage = {
  kind: 'closing',
  i18nKey: SERVER_NOTICE_KEYS.closing,
  shutdownAt: T,
  reason: 'update',
};
const RESTARTING: ServerNoticeMessage = {
  kind: 'restarting',
  i18nKey: SERVER_NOTICE_KEYS.restarting,
};

describe('countdownOf', () => {
  it('switches from minutes to seconds at 60 000 ms and rounds up', () => {
    expect(countdownOf(600_000)).toEqual({ unit: 'minutes', minutes: 10 });
    expect(countdownOf(540_001)).toEqual({ unit: 'minutes', minutes: 10 });
    expect(countdownOf(60_000)).toEqual({ unit: 'minutes', minutes: 1 });
    expect(countdownOf(59_999)).toEqual({ unit: 'seconds', seconds: 60 });
    expect(countdownOf(1_001)).toEqual({ unit: 'seconds', seconds: 2 });
    expect(countdownOf(1)).toEqual({ unit: 'seconds', seconds: 1 });
    expect(countdownOf(0)).toEqual({ unit: 'seconds', seconds: 1 });
    expect(countdownOf(-50)).toEqual({ unit: 'seconds', seconds: 1 });
  });
});

describe('banner', () => {
  it('counts down from remainingMs at receipt, not from shutdownAt', () => {
    // shutdownAt is far from the client clock (skew): only remainingMs counts.
    const state = bannerAfterNotice(HIDDEN_BANNER, scheduled(600_000, { shutdownAt: 5 }), 1_000);
    expect(state).toEqual({ mode: 'countdown', deadlineMs: 601_000, reason: null });
    expect(bannerTicks(state)).toBe(true);
    expect(text(bannerView(state, 1_000)?.text ?? null)).toBe('Údržba serveru za 10 minut');
    expect(text(bannerView(state, 541_000)?.text ?? null)).toBe('Údržba serveru za 1 minutu');
    expect(bannerView(state, 1_000)?.urgent).toBe(false);
    const last = bannerView(state, 601_000 - 3_000);
    expect(text(last?.text ?? null)).toBe('Údržba serveru za 3 sekundy');
    expect(last?.urgent).toBe(true);
    expect(last?.hintKey).toBe(MAINTENANCE_UI_KEYS.bannerHint);
  });

  it('shows the reason line and Czech plurals', () => {
    const state = bannerAfterNotice(HIDDEN_BANNER, scheduled(120_000, { reason: 'fix' }), 0);
    const view = bannerView(state, 0);
    expect(view?.reasonKey).toBe('notice.maintenance.reason.fix');
    expect(t(view?.reasonKey ?? '')).toBe('Důvod: oprava chyby.');
    expect(text(view?.text ?? null)).toBe('Údržba serveru za 2 minuty');
    expect(text(bannerView(state, 119_000)?.text ?? null)).toBe('Údržba serveru za 1 sekundu');
    expect(text(bannerView(state, 115_000)?.text ?? null)).toBe('Údržba serveru za 5 sekund');
  });

  it('a later reminder restarts the countdown; cancel hides; closing and restarting save', () => {
    let state: BannerState = bannerAfterNotice(HIDDEN_BANNER, scheduled(600_000), 0);
    state = bannerAfterNotice(state, scheduled(300_000), 301_500);
    expect(state).toMatchObject({ deadlineMs: 601_500 });
    expect(bannerAfterNotice(state, CANCELLED, 1)).toEqual(HIDDEN_BANNER);
    const closing = bannerAfterNotice(state, CLOSING, 2);
    expect(closing).toEqual({ mode: 'closing', reason: 'update' });
    expect(bannerTicks(closing)).toBe(false);
    const view = bannerView(closing, 3);
    expect(view).toMatchObject({ closing: true, hintKey: null, urgent: true });
    expect(text(view?.text ?? null)).toBe(t(MAINTENANCE_UI_KEYS.bannerClosing));
    expect(bannerAfterNotice(HIDDEN_BANNER, RESTARTING, 0)).toEqual({
      mode: 'closing',
      reason: null,
    });
  });

  it('shows "saving" once the countdown reached 0 without a closing notice', () => {
    const state = bannerAfterNotice(HIDDEN_BANNER, scheduled(5_000), 0);
    expect(bannerView(state, 5_000)).toMatchObject({ closing: true });
    expect(bannerView(state, 9_000)).toMatchObject({ closing: true });
  });

  it('ignores a scheduled notice without remainingMs and hides when hidden', () => {
    const { remainingMs: _ignored, ...bare } = scheduled(60_000);
    expect(bannerAfterNotice(HIDDEN_BANNER, bare, 0)).toEqual(HIDDEN_BANNER);
    expect(bannerView(HIDDEN_BANNER, 0)).toBeNull();
  });
});

describe('NoticeChat', () => {
  it('a new room may close again and is heard; the reason of the same window is not said twice', () => {
    const chat = new NoticeChat();
    const lines = (notice: ServerNoticeMessage) => chat.linesFor(notice).length;
    const closing: ServerNoticeMessage = {
      kind: 'closing',
      i18nKey: SERVER_NOTICE_KEYS.closing,
    };
    expect(lines(scheduled(600_000, { reason: 'update' }))).toBe(2);
    chat.roomChanged();
    expect(lines(scheduled(600_000, { reason: 'update' }))).toBe(1);
    expect(lines(closing)).toBe(1);
    expect(lines(closing)).toBe(0);
    chat.roomChanged();
    expect(lines(closing)).toBe(1);
  });
});

describe('chatLinesForNotice', () => {
  const run = (notices: ServerNoticeMessage[]) => {
    let state: NoticeChatState = EMPTY_NOTICE_CHAT;
    const out: string[][] = [];
    for (const notice of notices) {
      const result = chatLinesForNotice(state, notice);
      state = result.state;
      out.push(result.lines.map((line) => text(line) ?? ''));
    }
    return out;
  };

  it('posts the announcement with its reason, minute reminders and T-30 s, not the last 10 s', () => {
    const lines = run([
      scheduled(600_000, { reason: 'update' }),
      scheduled(300_000, { reason: 'update' }),
      scheduled(60_000, { reason: 'update' }),
      scheduled(30_000, { reason: 'update' }),
      scheduled(10_000, { reason: 'update' }),
      scheduled(9_000, { reason: 'update' }),
      scheduled(1_000, { reason: 'update' }),
      CLOSING,
    ]);
    expect(lines).toEqual([
      [
        'Za 10 minut začne údržba serveru. Postava se před vypnutím sama uloží.',
        'Důvod: nová verze hry.',
      ],
      ['Za 5 minut začne údržba serveru. Postava se před vypnutím sama uloží.'],
      ['Za 1 minutu začne údržba serveru. Postava se před vypnutím sama uloží.'],
      ['Za 30 sekund začne údržba serveru. Postava se před vypnutím sama uloží.'],
      [],
      [],
      [],
      [t(SERVER_NOTICE_KEYS.closing)],
    ]);
  });

  it('a join in the last 10 s still gets the announcement once', () => {
    const lines = run([scheduled(4_000), scheduled(3_000)]);
    expect(lines[0]).toEqual([
      'Za 4 sekundy začne údržba serveru. Postava se před vypnutím sama uloží.',
    ]);
    expect(lines[1]).toEqual([]);
  });

  it('a new window (other shutdownAt) is announced again; a changed reason is posted', () => {
    const lines = run([
      scheduled(600_000),
      scheduled(5_000, { shutdownAt: T + 1 }),
      scheduled(4_000, { shutdownAt: T + 1, reason: 'database' }),
    ]);
    expect(lines[1]).toHaveLength(1);
    expect(lines[2]).toEqual(['Důvod: údržba databáze.']);
  });

  it('cancel posts a line and resets; closing and restarting are posted once in a row', () => {
    const lines = run([
      scheduled(120_000, { reason: 'hardware' }),
      CANCELLED,
      scheduled(120_000, { reason: 'hardware' }),
      CLOSING,
      CLOSING,
      RESTARTING,
      RESTARTING,
    ]);
    expect(lines[1]).toEqual([t(SERVER_NOTICE_KEYS.cancelled)]);
    // Same window again after the cancel: announced again, reason again.
    expect(lines[2]).toHaveLength(2);
    expect(lines.slice(3)).toEqual([
      [t(SERVER_NOTICE_KEYS.closing)],
      [],
      [t(SERVER_NOTICE_KEYS.restarting)],
      [],
    ]);
  });

  it('never posts an unknown i18n key from the wire', () => {
    const evil = { kind: 'closing', i18nKey: 'ui.title.play' } satisfies ServerNoticeMessage;
    expect(noticeTextOf(evil)).toEqual({ key: SERVER_NOTICE_KEYS.closing });
    expect(noticeTextOf({ kind: 'restarting', i18nKey: 'x' })).toEqual({
      key: SERVER_NOTICE_KEYS.restarting,
    });
    expect(noticeTextOf({ kind: 'cancelled', i18nKey: 'x' })).toEqual({
      key: SERVER_NOTICE_KEYS.cancelled,
    });
    // Known key without remainingMs: its numeric params pass, strings are dropped.
    expect(
      noticeTextOf({
        kind: 'scheduled',
        i18nKey: SERVER_NOTICE_KEYS.scheduledMinutes,
        params: { minutes: 3, evil: 'text' },
      }),
    ).toEqual({ key: SERVER_NOTICE_KEYS.scheduledMinutes, params: { minutes: 3 } });
  });
});

describe('maintenance screen', () => {
  it('counts down to the next attempt, then says it is trying', () => {
    const retryAt = retryAtOf(15_000, 1_000);
    expect(retryAt).toBe(16_000);
    expect(text(retryText(retryAt, 1_000))).toBe('Další pokus o připojení za 15 sekund.');
    expect(text(retryText(retryAt, 14_500))).toBe('Další pokus o připojení za 2 sekundy.');
    expect(text(retryText(retryAt, 15_500))).toBe('Další pokus o připojení za 1 sekundu.');
    expect(retryText(retryAt, 16_000)).toEqual({ key: MAINTENANCE_UI_KEYS.screenRetrying });
    expect(retryText(retryAtOf(null, 1_000), 1_000)).toEqual({
      key: MAINTENANCE_UI_KEYS.screenRetrying,
    });
  });
});

describe('maintenanceNoteOf', () => {
  it('shows the time from the client clock plus remainingMs, then closed', () => {
    const snapshot = {
      info: { shutdownAt: 1, remainingMs: 600_000, reason: 'update' as const, closed: false },
      receivedAtMs: 1_000,
    };
    expect(maintenanceNoteOf(snapshot, 2_000)).toEqual({
      key: MAINTENANCE_UI_KEYS.titleScheduled,
      params: { at: 601_000 },
    });
    expect(maintenanceNoteOf(snapshot, 601_000)).toEqual({ key: MAINTENANCE_UI_KEYS.titleClosed });
    expect(
      maintenanceNoteOf({ ...snapshot, info: { ...snapshot.info, closed: true } }, 2_000),
    ).toEqual({ key: MAINTENANCE_UI_KEYS.titleClosed });
    expect(maintenanceNoteOf({ info: null, receivedAtMs: 0 }, 0)).toBeNull();
    expect(maintenanceNoteOf(null, 0)).toBeNull();
  });

  it('formats the time as a Czech short time', () => {
    const at = new Date(2026, 11, 21, 22, 30).getTime();
    const note = maintenanceNoteOf(
      {
        info: { shutdownAt: at, remainingMs: 60_000, reason: null, closed: false },
        receivedAtMs: at - 60_000,
      },
      at - 30_000,
    );
    expect(text(note)).toContain('dnes v 22:30');
  });

  it('adds the date when the window starts on another day (announced up to 24 h ahead)', () => {
    // Announced at 23:00 for 22:00 the next day: 23 h ahead, a bare "22:00" would read as today.
    const now = new Date(2026, 11, 21, 23, 0).getTime();
    const at = new Date(2026, 11, 22, 22, 0).getTime();
    const note = maintenanceNoteOf(
      {
        info: { shutdownAt: at, remainingMs: at - now, reason: null, closed: false },
        receivedAtMs: now,
      },
      now + 5 * 60_000,
    );
    expect(note).toEqual({ key: MAINTENANCE_UI_KEYS.titleScheduledDate, params: { at } });
    expect(text(note)).toMatch(/22\.\s?12\./);
    expect(text(note)).toContain('v 22:00');
    expect(text(note)).not.toContain('dnes');
    // Just after midnight the same window is "today".
    const later = new Date(2026, 11, 22, 0, 5).getTime();
    expect(
      maintenanceNoteOf(
        {
          info: { shutdownAt: at, remainingMs: at - now, reason: null, closed: false },
          receivedAtMs: now,
        },
        later,
      )?.key,
    ).toBe(MAINTENANCE_UI_KEYS.titleScheduled);
  });
});

describe('i18n', () => {
  it('uses exactly the required ui.maintenance keys, all present in cs.yaml', () => {
    const cs = catalog();
    expect(new Set(Object.values(MAINTENANCE_UI_KEYS))).toEqual(new Set(requiredKeys()));
    for (const key of [...Object.values(MAINTENANCE_UI_KEYS), ...MAINTENANCE_NOTICE_I18N_KEYS]) {
      expect(cs[key], key).toBeTypeOf('string');
      // Renders (no ICU error) with the params the client passes.
      expect(t(key, { minutes: 2, seconds: 2, at: 0 }), key).not.toBe(key);
    }
    expect(cs['error.maintenance']).toBeTypeOf('string');
  });
});
