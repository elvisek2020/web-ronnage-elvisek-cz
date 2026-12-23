/**
 * M5.1 events lite (ADR 0033, docs/milestones/M5.1.md §5): `content/events.yaml` becomes the
 * OPTIONAL bundle part `events` (added without a `CONTENT_FORMAT_VERSION` bump, like `audio` and
 * `moderation`). Without it the sim module `events` knows no invasion (`events.start` →
 * `unknown_event`), the XP boost is fixed at 1 and the server schedules nothing.
 *
 * - `invasions`: town invasions (waves of event mobs marching from a spawn circle outside the gate to
 *   a target point in a `town` area; success = every wave defeated, failure = time limit).
 * - `xp_boost`: XP factor bounds and the weekly boost windows (e.g. the weekend double XP).
 * - `schedule`: automatic invasion starts. All times are wall-clock times in `timezone`; the SERVER
 *   evaluates them (never the sim, which has no calendar) and sends system commands.
 *
 * Every number of the event rules lives here (no magic numbers in code). content-build checks the
 * cross references and bounds (`checkEvents`, tools/content-build/src/events.ts).
 */
import { z } from 'zod';
import {
  I18nKey,
  ItemId,
  MobId,
  NonNegativeInt,
  Positive,
  PositiveInt,
  Probability,
  Vec2,
  ZoneId,
  contentId,
} from './common';

export const EventId = contentId('event');
export type EventId = z.output<typeof EventId>;

/** Weekdays in schedule entries (ISO order, Monday first). */
export const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export const WeekdaySchema = z.enum(WEEKDAYS);
export type Weekday = z.output<typeof WeekdaySchema>;

/** Wall-clock time `HH:MM` (24 h, 00:00–23:59). */
export const ClockTimeSchema = z
  .string()
  .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, 'must be a time like "19:30"');

/** One mob group of a wave. */
export const InvasionWaveMobSchema = z.strictObject({
  /** Event mob template; content-build requires that it has NO `drop_table` (anti-farming). */
  mob: MobId,
  count: z.number().int().min(1).max(50),
});
export type InvasionWaveMob = z.output<typeof InvasionWaveMobSchema>;

export const InvasionWaveSchema = z.strictObject({
  mobs: z.array(InvasionWaveMobSchema).min(1).max(8),
});
export type InvasionWave = z.output<typeof InvasionWaveSchema>;

/** One possible reward item (weighted pick after `reward.item_chance` hit). */
export const InvasionRewardItemSchema = z.strictObject({
  item: ItemId,
  weight: PositiveInt,
  /** Stack size; non-stackable items must have 1 (content-build). */
  qty: PositiveInt,
  /** M4.16: only for characters of these levels (inclusive; an absent bound is open). */
  levels: z.strictObject({ min: PositiveInt.optional(), max: PositiveInt.optional() }).optional(),
});
export type InvasionRewardItem = z.output<typeof InvasionRewardItemSchema>;

/**
 * M4.16 (docs/milestones/M4.16.md §I): the reward follows the level of the character. A shape of its
 * own, because every later kind of event pays the same way.
 */
export const RewardByLevelSchema = z.strictObject({
  /** Share of `xp_to_next` of the character's level (0.04 = 4 % of a level). */
  xp_share: z.number().gt(0).max(0.25),
  /** Never less XP than this (the first levels need very little). */
  min_xp: NonNegativeInt,
  /** SP per XP. */
  sp_per_xp: z.number().min(0).max(1),
  /** Gold by level, one number per level up to the cap (`economy.test.ts` holds it near a level's income). */
  gold: z.array(NonNegativeInt).min(1).max(100),
});
export type RewardByLevel = z.output<typeof RewardByLevelSchema>;

export const InvasionRewardSchema = z.strictObject({
  /**
   * A contributor is rewarded when its points ≥ max(1, total points × min_share) (0 < x ≤ 0.5).
   * Points = damage dealt to event mobs + heal_weight × HP healed on fighting players.
   */
  min_share: z.number().gt(0).max(0.5),
  /**
   * M4.16: nobody needs more points than this, however many fight (optional; absent = no cap). Without
   * it a crowd or a few strong characters would shut the beginners out.
   */
  threshold_cap: PositiveInt.optional(),
  /**
   * An eligible contributor who is not in the zone when the run succeeds keeps the reward in the
   * room's memory this long (s) and gets it on the next join of the character (in-process only).
   */
  hold_s: NonNegativeInt,
  /** M4.16: XP, SP and gold by the character's level; then `xp`, `sp` and `currency` do not count. */
  by_level: RewardByLevelSchema.optional(),
  /** Fixed XP/SP per eligible contributor (NOT multiplied by the XP boost). */
  xp: NonNegativeInt,
  sp: NonNegativeInt,
  /** Fixed currency per eligible contributor (`balance.currency.id`, ledger reason `event_reward`). */
  currency: NonNegativeInt,
  /** Chance of one extra item per eligible contributor (own seeded stream). */
  item_chance: Probability,
  /** Weighted item list; required non-empty when `item_chance` > 0 (content-build). */
  items: z.array(InvasionRewardItemSchema).max(16).default([]),
});
export type InvasionReward = z.output<typeof InvasionRewardSchema>;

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
  contribution: z.strictObject({
    /** Points per HP healed (on players that fight the invasion); damage counts 1 per HP. */
    heal_weight: z.number().min(0).max(5),
    /**
     * M4.16: points for the first hit of a character on each event mob (optional, absent = 0): who
     * fights beside strong characters is counted although the mobs fall at once.
     */
    first_hit_points: z.number().min(0).max(100).optional(),
    /**
     * M4.16: points for the first `ally` skill used on each other fighting player in each wave
     * (optional, absent = 0): healers of a group that loses no health count too.
     */
    support_points: z.number().min(0).max(100).optional(),
  }),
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
