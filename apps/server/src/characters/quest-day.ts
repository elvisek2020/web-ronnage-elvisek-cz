/**
 * M6.1 (ADR 0051, docs/milestones/M6.1.md §3.6): the contract day. It starts at `rules.daily.reset_at`
 * wall-clock time of `rules.daily.timezone` and is named by the date it starts on, so 03:59 still
 * belongs to yesterday. Only the server knows it; the sim gets `quests.day_changed`. Pure: every
 * function takes epoch ms.
 */
import type { QuestRules } from '@ronnage/content-schema';
import { addDays, boundaryInstant, localParts, parseClock } from '../events/schedule';

export interface QuestDay {
  /** `YYYY-MM-DD` */
  readonly day: string;
  /** Epoch ms at which the next day starts. */
  readonly endsAtMs: number;
}

const pad = (value: number, length: number) => String(value).padStart(length, '0');
const dayName = (date: { year: number; month: number; day: number }) =>
  `${pad(date.year, 4)}-${pad(date.month, 2)}-${pad(date.day, 2)}`;

export function questDay(nowMs: number, daily: QuestRules['daily']): QuestDay {
  const { timezone, reset_at: resetAt } = daily;
  const { hour, minute } = parseClock(resetAt);
  const today = localParts(nowMs, timezone);
  /** Start of the contract day of a date; a reset time inside a DST gap starts right after it. */
  const startOf = (offset: number) => {
    const date = addDays(today.year, today.month, today.day, offset);
    return { date, atMs: boundaryInstant(timezone, date, hour, minute) ?? nowMs };
  };
  const start = startOf(0);
  if (nowMs < start.atMs) return { day: dayName(startOf(-1).date), endsAtMs: start.atMs };
  return { day: dayName(start.date), endsAtMs: startOf(1).atMs };
}

/** The date `days` before a contract day (`YYYY-MM-DD`; no time zone involved). */
export function questDayBefore(day: string, days: number): string {
  const [year = 1970, month = 1, date = 1] = day.split('-').map(Number);
  return dayName(addDays(year, month, date, -days));
}
