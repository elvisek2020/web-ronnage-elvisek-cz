/**
 * Pieces every kind of event shares (M5.1, docs/milestones/M5.1.md §5): ids, creatures of a wave, contribution and reward.
 * An invasion (events.ts) and a step of a chain (event-chains.ts) are made of them. Exported through events.ts.
 */
import { z } from 'zod';
import { ItemId, MobId, NonNegativeInt, PositiveInt, Probability, contentId } from './common';

export const EventId = contentId('event');
export type EventId = z.output<typeof EventId>;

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

/** What earns points in a run. */
export const ContributionSchema = z.strictObject({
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
});
export type Contribution = z.output<typeof ContributionSchema>;
