/**
 * P1.2 notice schedule and notice builders (ADR 0026, docs/milestones/P1.2.md §5.2). Pure
 * functions of a window and the wall clock, unit-tested with fixed times.
 */
import { SERVER_NOTICE_KEYS, type ServerNoticeMessage } from '@ronnage/protocol';
import type { MaintenanceWindowView } from './types';

/**
 * Seconds before `shutdownAt` at which a `scheduled` reminder is broadcast (besides the notice at
 * the announcement itself): 30, 15, 10, 5 and 1 min, 30 s, then every second of the last 10 s.
 */
export const MAINTENANCE_REMINDER_OFFSETS_S: readonly number[] = [
  1800, 900, 600, 300, 60, 30, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1,
];

const MINUTE_MS = 60_000;
const SECOND_MS = 1000;

/** Epoch ms as a non-negative integer (the wire schema wants ints). */
function epochMs(value: number): number {
  return Math.max(0, Math.round(value));
}

/**
 * Epoch ms of the reminders still due after `fromMs` (exclusive) for the window, ascending:
 * `shutdownAtMs - offset * 1000` for every offset whose time is > `fromMs` and < `shutdownAtMs`.
 */
export function reminderTimes(window: MaintenanceWindowView, fromMs: number): number[] {
  const { shutdownAtMs } = window;
  return MAINTENANCE_REMINDER_OFFSETS_S.map((offsetS) => shutdownAtMs - offsetS * SECOND_MS)
    .filter((at) => at > fromMs && at < shutdownAtMs)
    .sort((a, b) => a - b);
}

/**
 * `server_notice {kind: 'scheduled'}` for `nowMs`: remaining = max(0, shutdownAtMs − nowMs);
 * remaining ≥ 60 s → `SERVER_NOTICE_KEYS.scheduledMinutes` with `{minutes: ceil(remaining / 60 000)}`,
 * else `scheduledSeconds` with `{seconds: max(1, ceil(remaining / 1000))}`; `shutdownAt`,
 * `remainingMs` and `reason` (when set) filled in.
 */
export function scheduledNotice(window: MaintenanceWindowView, nowMs: number): ServerNoticeMessage {
  const remainingMs = epochMs(window.shutdownAtMs - nowMs);
  const notice: ServerNoticeMessage =
    remainingMs >= MINUTE_MS
      ? {
          kind: 'scheduled',
          i18nKey: SERVER_NOTICE_KEYS.scheduledMinutes,
          params: { minutes: Math.ceil(remainingMs / MINUTE_MS) },
        }
      : {
          kind: 'scheduled',
          i18nKey: SERVER_NOTICE_KEYS.scheduledSeconds,
          params: { seconds: Math.max(1, Math.ceil(remainingMs / SECOND_MS)) },
        };
  notice.shutdownAt = epochMs(window.shutdownAtMs);
  notice.remainingMs = remainingMs;
  if (window.reason !== null) notice.reason = window.reason;
  return notice;
}

/** `{kind: 'cancelled', i18nKey: SERVER_NOTICE_KEYS.cancelled}`. */
export function cancelledNotice(): ServerNoticeMessage {
  return { kind: 'cancelled', i18nKey: SERVER_NOTICE_KEYS.cancelled };
}

/** `{kind: 'closing', i18nKey: SERVER_NOTICE_KEYS.closing, shutdownAt, reason?}`. */
export function closingNotice(window: MaintenanceWindowView): ServerNoticeMessage {
  const notice: ServerNoticeMessage = {
    kind: 'closing',
    i18nKey: SERVER_NOTICE_KEYS.closing,
    shutdownAt: epochMs(window.shutdownAtMs),
  };
  if (window.reason !== null) notice.reason = window.reason;
  return notice;
}

/** `{kind: 'restarting', i18nKey: SERVER_NOTICE_KEYS.restarting}` (SIGTERM drain). */
export function restartingNotice(): ServerNoticeMessage {
  return { kind: 'restarting', i18nKey: SERVER_NOTICE_KEYS.restarting };
}
