/**
 * P1.2 announced maintenance on the client (ADR 0026, docs/milestones/P1.2.md §9,
 * docs/modules/client-maintenance.md): every decision of the countdown banner, the chat Systém
 * lines, the "Probíhá údržba" screen and the title/lobby line, as pure functions. The DOM files
 * (`maintenance-banner.ts`, `maintenance-screen.ts`) only render what these return.
 *
 * Time: the server sends `remainingMs` (its `shutdownAt` minus its clock), the client counts down
 * from the moment it received it (`receivedAtMs`, client clock). `shutdownAt` itself is never
 * compared with the client clock, so a skewed browser clock does not matter.
 */
import {
  MAINTENANCE_NOTICE_I18N_KEYS,
  MAINTENANCE_REASONS,
  SERVER_NOTICE_KEYS,
  maintenanceReasonKey,
  type MaintenanceInfo,
  type MaintenanceReason,
  type ServerNoticeMessage,
} from '@ronnage/protocol';

/** A translated text: i18n key plus ICU params. */
export interface MaintenanceText {
  key: string;
  params?: Record<string, number>;
}

/** Client-only keys (`ui.maintenance.*`, required by content-build). */
export const MAINTENANCE_UI_KEYS = {
  bannerMinutes: 'ui.maintenance.banner_minutes',
  bannerSeconds: 'ui.maintenance.banner_seconds',
  bannerHint: 'ui.maintenance.banner_hint',
  bannerClosing: 'ui.maintenance.banner_closing',
  screenTitle: 'ui.maintenance.screen_title',
  screenText: 'ui.maintenance.screen_text',
  screenRetryIn: 'ui.maintenance.screen_retry_in',
  screenRetrying: 'ui.maintenance.screen_retrying',
  screenRetryNow: 'ui.maintenance.screen_retry_now',
  screenBack: 'ui.maintenance.screen_back',
  titleScheduled: 'ui.maintenance.title_scheduled',
  titleScheduledDate: 'ui.maintenance.title_scheduled_date',
  titleClosed: 'ui.maintenance.title_closed',
} as const;

const MINUTE_MS = 60_000;
/** The banner turns "urgent" (stronger colour) in the last minute. */
export const BANNER_URGENT_MS = MINUTE_MS;
/**
 * Reminders with more than this much time left go to the chat as well (announcement, minute
 * reminders, T-30 s); the per-second reminders of the last 10 s only update the banner.
 */
export const CHAT_REMINDER_MIN_MS = 10_000;

/**
 * Minutes or seconds left, like the server (P1.2 §3.1): ≥ 60 000 ms → whole minutes rounded up,
 * else whole seconds rounded up, at least 1.
 */
export function countdownOf(
  remainingMs: number,
): { unit: 'minutes'; minutes: number } | { unit: 'seconds'; seconds: number } {
  const ms = Math.max(0, remainingMs);
  if (ms >= MINUTE_MS) return { unit: 'minutes', minutes: Math.ceil(ms / MINUTE_MS) };
  return { unit: 'seconds', seconds: Math.max(1, Math.ceil(ms / 1000)) };
}

/** `minutesKey {minutes}` or `secondsKey {seconds}` for the time left. */
export function countdownText(
  remainingMs: number,
  minutesKey: string,
  secondsKey: string,
): MaintenanceText {
  const left = countdownOf(remainingMs);
  return left.unit === 'minutes'
    ? { key: minutesKey, params: { minutes: left.minutes } }
    : { key: secondsKey, params: { seconds: left.seconds } };
}

function isReason(value: unknown): value is MaintenanceReason {
  return typeof value === 'string' && (MAINTENANCE_REASONS as readonly string[]).includes(value);
}

// --- banner -----------------------------------------------------------------------------------

/** What the top banner shows; changed only by notices and by leaving maintenance. */
export type BannerState =
  | { mode: 'hidden' }
  /** Counting down to `deadlineMs` (client clock: receipt time + `remainingMs`). */
  | { mode: 'countdown'; deadlineMs: number; reason: MaintenanceReason | null }
  /** `closing` / `restarting` received: the server is saving and will close the connection. */
  | { mode: 'closing'; reason: MaintenanceReason | null };

export const HIDDEN_BANNER: BannerState = { mode: 'hidden' };

/**
 * The banner after a notice received at `receivedAtMs` (client clock). `scheduled` (re)starts the
 * countdown from `remainingMs` (a notice without it is ignored: the server always sends it);
 * `cancelled` hides it; `closing` and `restarting` switch to "saving".
 */
export function bannerAfterNotice(
  state: BannerState,
  notice: ServerNoticeMessage,
  receivedAtMs: number,
): BannerState {
  const reason = isReason(notice.reason) ? notice.reason : null;
  switch (notice.kind) {
    case 'scheduled':
      if (notice.remainingMs === undefined) return state;
      return { mode: 'countdown', deadlineMs: receivedAtMs + notice.remainingMs, reason };
    case 'cancelled':
      return HIDDEN_BANNER;
    case 'closing':
      return { mode: 'closing', reason };
    case 'restarting':
      return { mode: 'closing', reason: null };
  }
}

export interface BannerView {
  /** Main line (`banner_minutes` / `banner_seconds` / `banner_closing`). */
  text: MaintenanceText;
  /** Second line: `banner_hint` while counting down, null when closing. */
  hintKey: string | null;
  /** `notice.maintenance.reason.<r>` or null. */
  reasonKey: string | null;
  closing: boolean;
  /** Last minute (or closing): stronger colour. */
  urgent: boolean;
}

/**
 * What the banner renders at `nowMs`; null = hidden. A countdown that reached 0 without a
 * `closing` notice (late poll, lagging socket) shows "saving" already.
 */
export function bannerView(state: BannerState, nowMs: number): BannerView | null {
  if (state.mode === 'hidden') return null;
  const reasonKey = state.reason ? maintenanceReasonKey(state.reason) : null;
  const remaining = state.mode === 'countdown' ? state.deadlineMs - nowMs : 0;
  if (state.mode === 'closing' || remaining <= 0) {
    return {
      text: { key: MAINTENANCE_UI_KEYS.bannerClosing },
      hintKey: null,
      reasonKey,
      closing: true,
      urgent: true,
    };
  }
  return {
    text: countdownText(
      remaining,
      MAINTENANCE_UI_KEYS.bannerMinutes,
      MAINTENANCE_UI_KEYS.bannerSeconds,
    ),
    hintKey: MAINTENANCE_UI_KEYS.bannerHint,
    reasonKey,
    closing: false,
    urgent: remaining <= BANNER_URGENT_MS,
  };
}

/** True while the banner needs its 1 s timer (a countdown is running). */
export function bannerTicks(state: BannerState): boolean {
  return state.mode === 'countdown';
}

// --- chat Systém lines --------------------------------------------------------------------------

/** What was already posted to the chat (per world visit). */
export interface NoticeChatState {
  /** `shutdownAt` of the last posted `scheduled` window (null = none / after a cancel). */
  window: number | null;
  /** `<shutdownAt>|<reason>` whose reason line was posted. */
  reasonPosted: string | null;
  /** Kind of the last posted notice (dedupes a repeated `closing` / `restarting`). */
  lastKind: ServerNoticeMessage['kind'] | null;
}

export const EMPTY_NOTICE_CHAT: NoticeChatState = {
  window: null,
  reasonPosted: null,
  lastKind: null,
};

/** i18n key for a notice: the server's key when it is a known notice key, else by kind. */
export function noticeTextOf(notice: ServerNoticeMessage): MaintenanceText {
  if (notice.kind === 'scheduled' && notice.remainingMs !== undefined) {
    return countdownText(
      notice.remainingMs,
      SERVER_NOTICE_KEYS.scheduledMinutes,
      SERVER_NOTICE_KEYS.scheduledSeconds,
    );
  }
  if (MAINTENANCE_NOTICE_I18N_KEYS.includes(notice.i18nKey)) {
    const params: Record<string, number> = {};
    for (const [name, value] of Object.entries(notice.params ?? {})) {
      if (typeof value === 'number' && Number.isFinite(value)) params[name] = value;
    }
    return Object.keys(params).length > 0
      ? { key: notice.i18nKey, params }
      : { key: notice.i18nKey };
  }
  switch (notice.kind) {
    case 'scheduled':
      return { key: MAINTENANCE_UI_KEYS.bannerHint };
    case 'cancelled':
      return { key: SERVER_NOTICE_KEYS.cancelled };
    case 'closing':
      return { key: SERVER_NOTICE_KEYS.closing };
    case 'restarting':
      return { key: SERVER_NOTICE_KEYS.restarting };
  }
}

/**
 * Chat Systém lines for a notice (P1.2 §9.3): the announcement (first notice of a window, also a
 * join during the countdown), reminders with more than 10 s left (minutes and T-30 s), the
 * reason once per window, `cancelled`, `closing` and `restarting` (once in a row). The
 * per-second reminders of the last 10 s only update the banner.
 */
export function chatLinesForNotice(
  state: NoticeChatState,
  notice: ServerNoticeMessage,
): { lines: MaintenanceText[]; state: NoticeChatState } {
  switch (notice.kind) {
    case 'scheduled': {
      const window = notice.shutdownAt ?? state.window ?? 0;
      const first = window !== state.window;
      const remaining = notice.remainingMs ?? Number.POSITIVE_INFINITY;
      const lines: MaintenanceText[] = [];
      if (first || remaining > CHAT_REMINDER_MIN_MS) lines.push(noticeTextOf(notice));
      const reason = isReason(notice.reason) ? notice.reason : null;
      const reasonId = reason ? `${window}|${reason}` : null;
      let reasonPosted = first ? null : state.reasonPosted;
      if (reason && reasonId !== reasonPosted) {
        lines.push({ key: maintenanceReasonKey(reason) });
        reasonPosted = reasonId;
      }
      return { lines, state: { window, reasonPosted, lastKind: 'scheduled' } };
    }
    case 'cancelled':
      return {
        lines: [noticeTextOf(notice)],
        state: { ...EMPTY_NOTICE_CHAT, lastKind: 'cancelled' },
      };
    case 'closing':
    case 'restarting': {
      const lines = state.lastKind === notice.kind ? [] : [noticeTextOf(notice)];
      return { lines, state: { ...state, lastKind: notice.kind } };
    }
  }
}

/** The lines of one visit of the world. */
export class NoticeChat {
  private state = EMPTY_NOTICE_CHAT;

  linesFor(notice: ServerNoticeMessage): readonly MaintenanceText[] {
    const { lines, state } = chatLinesForNotice(this.state, notice);
    this.state = state;
    return lines;
  }

  /** The next room may close as well; the reason of a window that goes on was said. */
  roomChanged(): void {
    this.state = { ...this.state, lastKind: null };
  }
}

// --- maintenance screen -------------------------------------------------------------------------

/**
 * The retry line of the "Probíhá údržba" screen. `retryAtMs` = when the next automatic attempt
 * starts (client clock), null while one is running.
 */
export function retryText(retryAtMs: number | null, nowMs: number): MaintenanceText {
  if (retryAtMs === null || retryAtMs - nowMs <= 0)
    return { key: MAINTENANCE_UI_KEYS.screenRetrying };
  return {
    key: MAINTENANCE_UI_KEYS.screenRetryIn,
    params: { seconds: Math.max(1, Math.ceil((retryAtMs - nowMs) / 1000)) },
  };
}

/** Deadline of the next attempt from a `maintenance` status received at `receivedAtMs`. */
export function retryAtOf(retryInMs: number | null, receivedAtMs: number): number | null {
  return retryInMs === null ? null : receivedAtMs + Math.max(0, retryInMs);
}

// --- title screen and lobby ---------------------------------------------------------------------

/** `GET /api/meta .maintenance` and the client time when the response arrived. */
export interface MaintenanceSnapshot {
  info: MaintenanceInfo | null;
  receivedAtMs: number;
}

/** Whether two epoch-ms instants fall on the same calendar day of the client's time zone. */
function sameLocalDay(aMs: number, bMs: number): boolean {
  const a = new Date(aMs);
  const b = new Date(bMs);
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

/**
 * The line of the title screen and the character list: `title_scheduled {at}` ("dnes v 22:30")
 * when the window starts today on the client, else `title_scheduled_date {at}` with the date too
 * (a window may be announced up to MAINTENANCE_LIMITS.maxLeadS = 24 h ahead, so a bare time would
 * read as today). `at` = client clock + server `remainingMs` (epoch ms for ICU `{at, time, short}`
 * / `{at, date, short}`); `title_closed` once closed (or once that time passed on the client), null
 * without a window.
 */
export function maintenanceNoteOf(
  snapshot: MaintenanceSnapshot | null,
  nowMs: number,
): MaintenanceText | null {
  const info = snapshot?.info;
  if (!snapshot || !info) return null;
  const at = snapshot.receivedAtMs + info.remainingMs;
  if (info.closed || at <= nowMs) return { key: MAINTENANCE_UI_KEYS.titleClosed };
  const key = sameLocalDay(at, nowMs)
    ? MAINTENANCE_UI_KEYS.titleScheduled
    : MAINTENANCE_UI_KEYS.titleScheduledDate;
  return { key, params: { at } };
}
