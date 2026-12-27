/**
 * P3 (docs/milestones/T2.md §4.5): `zone.lamps`: lamps in the world anybody may light, also at level 1. They burn for a while for everybody, and
 * while all of a group burn a creature leaves out one of its skills: the job of whoever is too weak to stand in front of it. Lit by `quest_use`,
 * told by `lamps`. Module `lamps` of the simulation.
 */
import { z } from 'zod';
import { I18nKey, MobId, Positive, PositiveInt, Probability, SkillId, Vec2 } from './common';

/** Bounds shared with the wire (`LAMP_WIRE_LIMITS` of @ronnage/protocol, a content-build test keeps both in step). */
export const LAMP_LIMITS = { maxGroups: 4, maxPoints: 4, maxIdLength: 32 } as const;

export const ZoneLampsSchema = z.strictObject({
  /** The object of the `quest_use`; no quest object, find or object of an event may have it. */
  id: z
    .string()
    .max(LAMP_LIMITS.maxIdLength)
    .regex(/^[a-z0-9]+(?:_[a-z0-9]+)*$/, 'must be snake_case'),
  /** On the plate („Lampa u Dvorku“). */
  name_key: I18nKey,
  points: z.array(Vec2).min(1).max(LAMP_LIMITS.maxPoints),
  use_s: Positive.max(10),
  use_radius_m: Positive.max(10),
  /** How long one burns (s); lighting a burning one begins its time again. */
  burn_s: Positive.max(600),
  /** While every lamp of the group burns, this creature does not begin this skill. */
  quiets: z.strictObject({ mob: MobId, skill: SkillId }),
  /**
   * What somebody gets who lit one of them for others, when the creature is beaten: a share of its own level, no gold and no things. Not for
   * whoever has a part in the kill itself, and only when all of them burned at once in the last `within_s`. Absent = nothing.
   */
  thanks: z
    .strictObject({
      xp_share: Positive.max(0.05),
      min_xp: PositiveInt.max(100),
      sp_per_xp: Probability,
      within_s: Positive.max(600),
      /** `system_msg` to the helper. */
      notice_key: I18nKey,
    })
    .optional(),
});
export type ZoneLamps = z.output<typeof ZoneLampsSchema>;
export type LampThanks = NonNullable<ZoneLamps['thanks']>;
