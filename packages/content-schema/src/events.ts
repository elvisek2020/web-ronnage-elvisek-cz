/**
 * M5.1 events lite (ADR 0033, docs/milestones/M5.1.md §5): `content/events.yaml` becomes the
 * OPTIONAL bundle part `events` (added without a `CONTENT_FORMAT_VERSION` bump, like `audio` and
 * `moderation`). Without it the sim module `events` knows no invasion (`events.start` →
 * `unknown_event`), the XP boost is fixed at 1 and the server schedules nothing.
 *
 * - `invasions`: town invasions (waves of event mobs marching from a spawn circle outside the gate to
 *   a target point in a `town` area; success = every wave defeated, failure = time limit).
 * - `chains` (R2.3): events of several steps that start by somebody being there, not by the clock.
 * - `xp_boost`: XP factor bounds and the weekly boost windows (e.g. the weekend double XP).
 * - `schedule`: automatic invasion starts. All times are wall-clock times in `timezone`; the SERVER
 *   evaluates them (never the sim, which has no calendar) and sends system commands.
 *
 * Every number of the event rules lives here (no magic numbers in code). content-build checks the
 * cross references and bounds (`checkEvents`, tools/content-build/src/events.ts).
 */
import { z } from 'zod';
import { I18nKey, NonNegativeInt, Positive, PositiveInt, Vec2, ZoneId } from './common';
import { chainOf, EventChainSchema } from './event-chains';
import {
  ContributionSchema,
  EventId,
  InvasionRewardSchema,
  InvasionWaveSchema,
} from './event-parts';

export * from './event-chains';
export * from './event-parts';

/** Weekdays in schedule entries (ISO order, Monday first). */
export const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export const WeekdaySchema = z.enum(WEEKDAYS);
export type Weekday = z.output<typeof WeekdaySchema>;

/** Wall-clock time `HH:MM` (24 h, 00:00–23:59). */
export const ClockTimeSchema = z
  .string()
  .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, 'must be a time like "19:30"');

export const InvasionSchema = z.strictObject({
  id: EventId,
  name_key: I18nKey,
  zone: ZoneId,
  /** Id of the defended zone area (`zones/<zone>.yaml` `areas`, must be `kind: town`). */
  area: z.string().regex(/^[a-z0-9]+(?:_[a-z0-9]+)*$/),
  /** March goal of the event mobs (the town square); walkable and inside `area` (content-build). */
  target: Vec2,
  /** Where waves appear (outside the town gate); centre walkable, outside `area` (content-build). */
  spawn: z.strictObject({ center: Vec2, radius: Positive }),
  /** Countdown between the announcement and the first wave (0 = the first wave comes at once). */
  announce_s: NonNegativeInt,
  /** Time limit from the first wave; running out = `failure`. */
  duration_s: PositiveInt,
  /** Pause after a fully defeated wave before the next one. */
  wave_gap_s: NonNegativeInt,
  /** The next wave comes at the latest this long after the previous one spawned (even if alive). */
  wave_interval_s: PositiveInt,
  /** `success` / `failure` stays on the banner this long, then the phase becomes `ended`. */
  result_s: NonNegativeInt,
  /** Cap of living event mobs (the rest of a wave waits); ≥ the largest wave (content-build). */
  max_alive: z.number().int().min(1).max(200),
  waves: z.array(InvasionWaveSchema).min(1).max(20),
  contribution: ContributionSchema,
  reward: InvasionRewardSchema,
});
export type Invasion = z.output<typeof InvasionSchema>;

/** A weekly XP boost window, `from` inclusive, `to` exclusive (wraps over Sunday → Monday). */
export const XpBoostWindowSchema = z.strictObject({
  id: z.string().regex(/^[a-z0-9]+(?:_[a-z0-9]+)*$/),
  /** ≤ `xp_boost.max_factor` (content-build). */
  factor: z.number().gt(1).max(10),
  from: z.strictObject({ day: WeekdaySchema, time: ClockTimeSchema }),
  to: z.strictObject({ day: WeekdaySchema, time: ClockTimeSchema }),
});
export type XpBoostWindow = z.output<typeof XpBoostWindowSchema>;

export const XpBoostRulesSchema = z.strictObject({
  /** Highest factor a window, a GM or the CLI may set (≤ protocol `EVENT_LIMITS.maxXpFactor`). */
  max_factor: z.number().min(1).max(10),
  /** A manual boost without `off` ends by itself after this many hours (forgotten boosts). */
  manual_max_hours: z
    .number()
    .int()
    .min(1)
    .max(24 * 14),
  windows: z.array(XpBoostWindowSchema).max(14).default([]),
});
export type XpBoostRules = z.output<typeof XpBoostRulesSchema>;

/** Automatic invasion start: every listed weekday at `at` (in `timezone`). */
export const InvasionScheduleEntrySchema = z.strictObject({
  event: EventId,
  days: z.array(WeekdaySchema).min(1).max(7),
  at: ClockTimeSchema,
});
export type InvasionScheduleEntry = z.output<typeof InvasionScheduleEntrySchema>;

export const EventsContentSchema = z.strictObject({
  /** IANA time zone of every wall-clock time in this file (content-build checks it with Intl). */
  timezone: z.string().min(1).max(64),
  invasions: z.array(InvasionSchema).max(32).default([]),
  /** R2.3 (optional): events of several steps, `event.*` ids are unique over both lists (event-chains.ts). */
  chains: z.array(EventChainSchema).max(8).optional(),
  xp_boost: XpBoostRulesSchema,
  schedule: z
    .strictObject({ invasions: z.array(InvasionScheduleEntrySchema).max(32).default([]) })
    .default({ invasions: [] }),
});
export type EventsContent = z.output<typeof EventsContentSchema>;

/** The invasion with that id (undefined when the bundle has no `events` part or no such id). */
export function invasionOf(
  events: EventsContent | undefined,
  eventId: string,
): Invasion | undefined {
  return events?.invasions.find((invasion) => invasion.id === eventId);
}

/** Name of an invasion or a chain, undefined for an unknown id. */
export function eventNameKeyOf(
  events: EventsContent | undefined,
  eventId: string,
): string | undefined {
  return (invasionOf(events, eventId) ?? chainOf(events, eventId))?.name_key;
}
