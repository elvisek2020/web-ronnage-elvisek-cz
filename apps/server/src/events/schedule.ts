/**
 * M5.1 (ADR 0033, docs/milestones/M5.1.md §6.2): pure calendar helpers of the server. The sim has
 * no calendar: the server evaluates `content/events.yaml` (`timezone`, XP boost windows, invasion
 * schedule) against the wall clock and sends system commands. Every function takes epoch ms, so
 * tests pass fixed instants (no `Date.now()` inside). Wall-clock conversion uses
 * `Intl.DateTimeFormat` with the content `timezone` (DST-safe: a window boundary is the local time,
 * whatever the UTC offset is that day).
 *
 * Tested in apps/server/test/events-schedule.test.ts (Saturday 00:00 / Monday 00:00 in
 * Europe/Prague in winter and summer time, the DST switch nights, schedule edge minutes, `from` >
 * `to` wrap).
 */
import { WEEKDAYS, type EventsContent, type Weekday } from '@ronnage/content-schema';

/** The XP boost the schedule asks for at an instant. */
export interface ScheduledXpBoost {
  /** Window id from content (`weekend`). */
  readonly windowId: string;
  readonly factor: number;
  /** Epoch ms at which this window ends (the next `to` boundary). */
  readonly endsAtMs: number;
}

/** A scheduled invasion start. */
export interface DueInvasion {
  readonly eventId: string;
  /** Epoch ms of the scheduled local time. */
  readonly atMs: number;
}

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const MINUTES_PER_DAY = 24 * 60;
/** `nextInvasion` looks this far ahead (a weekly schedule always has one within 7 days). */
const NEXT_INVASION_HORIZON_MS = 8 * DAY_MS;
/**
 * `dueInvasions` never looks further back than this (a server that was suspended for days does not
 * replay a week of invasions).
 */
const MAX_DUE_SPAN_MS = 8 * DAY_MS;
/** A `to` boundary that falls into a DST gap moves forward minute by minute at most this often. */
const GAP_SEARCH_MINUTES = 180;

interface LocalParts {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
  readonly second: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterOf(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone);
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
      hourCycle: 'h23',
    });
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

/** Wall-clock parts of an instant in `timeZone`. */
export function localParts(ms: number, timeZone: string): LocalParts {
  const values: Record<string, number> = {};
  for (const part of formatterOf(timeZone).formatToParts(ms)) {
    if (part.type !== 'literal') values[part.type] = Number(part.value);
  }
  return {
    year: values.year ?? 1970,
    month: values.month ?? 1,
    day: values.day ?? 1,
    hour: (values.hour ?? 0) % 24,
    minute: values.minute ?? 0,
    second: values.second ?? 0,
  };
}

/** UTC offset of `timeZone` at the instant (ms, local − UTC). */
function offsetAt(ms: number, timeZone: string): number {
  const p = localParts(ms, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(ms / 1000) * 1000;
}

/** ISO weekday index (0 = Monday) of a calendar date. */
function weekdayOfDate(year: number, month: number, day: number): number {
  return (new Date(Date.UTC(year, month - 1, day)).getUTCDay() + 6) % 7;
}

/** The calendar date `days` after the given one (proleptic Gregorian, no time zone). */
export function addDays(
  year: number,
  month: number,
  day: number,
  days: number,
): { year: number; month: number; day: number } {
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

export function parseClock(time: string): { hour: number; minute: number } {
  const [hour, minute] = time.split(':').map(Number);
  return { hour: hour ?? 0, minute: minute ?? 0 };
}

/**
 * The instant of a local wall-clock time in `timeZone`: the first occurrence when the time exists
 * twice (autumn), null when it does not exist (spring gap).
 */
export function localTimeToInstant(
  timeZone: string,
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
): number | null {
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  const candidates = new Set<number>();
  for (const probe of [wall - DAY_MS, wall, wall + DAY_MS]) {
    candidates.add(wall - offsetAt(probe, timeZone));
  }
  let best: number | null = null;
  for (const instant of candidates) {
    const p = localParts(instant, timeZone);
    if (
      p.year === year &&
      p.month === month &&
      p.day === day &&
      p.hour === hour &&
      p.minute === minute &&
      (best === null || instant < best)
    ) {
      best = instant;
    }
  }
  return best;
}

const weekdayIndex = (day: Weekday) => WEEKDAYS.indexOf(day);

/**
 * The active window at `nowMs` (`from` ≤ local time < `to`, weekly, wrapping over Sunday → Monday),
 * the one with the highest factor when several overlap (ties: earlier in the list); null when none
 * or when `events` is undefined. The factor is NOT clamped here (the caller clamps with
 * `clampXpFactor(factor, xp_boost.max_factor)`).
 */
export function scheduledXpBoostAt(
  events: EventsContent | undefined,
  nowMs: number,
): ScheduledXpBoost | null {
  if (events === undefined || events.xp_boost.windows.length === 0) return null;
  const timeZone = events.timezone;
  const now = localParts(nowMs, timeZone);
  const weekday = weekdayOfDate(now.year, now.month, now.day);
  const minuteOfWeek = weekday * MINUTES_PER_DAY + now.hour * 60 + now.minute;

  let chosen: (typeof events.xp_boost.windows)[number] | null = null;
  for (const window of events.xp_boost.windows) {
    const from = parseClock(window.from.time);
    const to = parseClock(window.to.time);
    const fromMinute =
      weekdayIndex(window.from.day) * MINUTES_PER_DAY + from.hour * 60 + from.minute;
    const toMinute = weekdayIndex(window.to.day) * MINUTES_PER_DAY + to.hour * 60 + to.minute;
    const active =
      fromMinute < toMinute
        ? minuteOfWeek >= fromMinute && minuteOfWeek < toMinute
        : fromMinute > toMinute && (minuteOfWeek >= fromMinute || minuteOfWeek < toMinute);
    if (active && (chosen === null || window.factor > chosen.factor)) chosen = window;
  }
  if (chosen === null) return null;

  const to = parseClock(chosen.to.time);
  const toWeekday = weekdayIndex(chosen.to.day);
  for (let ahead = 0; ahead <= 7; ahead++) {
    const date = addDays(now.year, now.month, now.day, ahead);
    if (weekdayOfDate(date.year, date.month, date.day) !== toWeekday) continue;
    const endsAtMs = boundaryInstant(timeZone, date, to.hour, to.minute);
    if (endsAtMs !== null && endsAtMs > nowMs) {
      return { windowId: chosen.id, factor: chosen.factor, endsAtMs };
    }
  }
  return null;
}

/** A window boundary: the local time, or the first existing minute after it (DST gap). */
export function boundaryInstant(
  timeZone: string,
  date: { year: number; month: number; day: number },
  hour: number,
  minute: number,
): number | null {
  const base = Date.UTC(date.year, date.month - 1, date.day, hour, minute);
  for (let shift = 0; shift <= GAP_SEARCH_MINUTES; shift++) {
    const wall = new Date(base + shift * MINUTE_MS);
    const instant = localTimeToInstant(
      timeZone,
      wall.getUTCFullYear(),
      wall.getUTCMonth() + 1,
      wall.getUTCDate(),
      wall.getUTCHours(),
      wall.getUTCMinutes(),
    );
    if (instant !== null) return instant;
  }
  return null;
}

/**
 * Scheduled invasion starts with `fromMs < atMs ≤ toMs`, ascending by `atMs` (ties: schedule
 * order). The server calls it every poll with the previous poll's `toMs` as `fromMs`; at startup
 * `fromMs = toMs = now` (missed starts are never replayed). A local time that does not exist (DST
 * spring gap) is skipped; one that exists twice (autumn) fires once (the first occurrence).
 */
export function dueInvasions(
  events: EventsContent | undefined,
  fromMs: number,
  toMs: number,
): DueInvasion[] {
  if (events === undefined || toMs <= fromMs) return [];
  const entries = events.schedule.invasions;
  if (entries.length === 0) return [];
  const from = Math.max(fromMs, toMs - MAX_DUE_SPAN_MS);
  const timeZone = events.timezone;
  const start = localParts(from, timeZone);
  const end = localParts(toMs, timeZone);
  const spanDays =
    Math.round(
      (Date.UTC(end.year, end.month - 1, end.day) -
        Date.UTC(start.year, start.month - 1, start.day)) /
        DAY_MS,
    ) + 1;

  const due: { eventId: string; atMs: number; order: number }[] = [];
  entries.forEach((entry, order) => {
    const at = parseClock(entry.at);
    const days = new Set(entry.days.map(weekdayIndex));
    for (let offset = -1; offset <= spanDays; offset++) {
      const date = addDays(start.year, start.month, start.day, offset);
      if (!days.has(weekdayOfDate(date.year, date.month, date.day))) continue;
      const atMs = localTimeToInstant(
        timeZone,
        date.year,
        date.month,
        date.day,
        at.hour,
        at.minute,
      );
      if (atMs !== null && atMs > from && atMs <= toMs) {
        due.push({ eventId: entry.event, atMs, order });
      }
    }
  });
  due.sort((a, b) => a.atMs - b.atMs || a.order - b.order);
  return due.map(({ eventId, atMs }) => ({ eventId, atMs }));
}

/** The next scheduled invasion after `nowMs` within 8 days (CLI `status`), or null. */
export function nextInvasion(events: EventsContent | undefined, nowMs: number): DueInvasion | null {
  return dueInvasions(events, nowMs, nowMs + NEXT_INVASION_HORIZON_MS)[0] ?? null;
}
