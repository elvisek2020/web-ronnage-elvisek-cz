/**
 * P2 to P5 (docs/milestones/T2.md §4.2): creatures that live in what the sea lost, and strong ones nobody has to beat alone. Content only,
 * nothing of it goes over the wire: the client finds the looks by `MobState.templateId` (`RenderCatalog.tenants`).
 */
import { z } from 'zod';
import { I18nKey, Positive, PositiveInt, SkillId } from './common';
import { QuestObjectId } from './quests';

/**
 * What a creature carries on its back, drawn by the own code of the client (`render/figures/roofs`), no model file. `bucket_painted` belongs to
 * the rare one (Hubertův bratranec), `ship_cabin` is the cabin of the Bludice with its lamp.
 */
export const MOB_ROOFS = [
  'bucket',
  'keg',
  'bucket_painted',
  'bathing_cabin',
  'boat_upturned',
  'ship_cabin',
  'barrel_pile',
  'coach_back',
] as const;
export const MobRoofSchema = z.enum(MOB_ROOFS);
export type MobRoof = z.output<typeof MobRoofSchema>;

/** `moves_out`: the roof falls on the sand and stays a moment, the creature hurries off without it. Absent = it falls like every other. */
export const TENANT_DEFEATS = ['moves_out'] as const;

const CallSchema = z.strictObject({
  /** `mob_call.<voice>.<call>` with call1 to call4 or flee, as of a person; without a clip it is only read. */
  text_key: I18nKey,
});

/** Fields of `MobAppearanceSchema`, all optional; a person says the same in `person`. */
export const MobTenantShape = {
  /** One of them for each creature, the same for everybody: `roofOf` of @ronnage/shared by its entity id. */
  roof: z.array(MobRoofSchema).min(1).max(4).optional(),
  calls: z
    .strictObject({
      /** One of them when it finds an enemy. */
      fight: z.array(CallSchema).min(1).max(4),
      /** When it is beaten. */
      flee: CallSchema.optional(),
      /** When it begins this skill. */
      cast: z.partialRecord(SkillId, CallSchema).optional(),
      /**
       * The creature of a private fight (`content/encounters`): what it says when each of its phases begins, the first one with the fight; a phase
       * without a word is silent. With it neither chance nor `fight` makes it speak.
       */
      phases: z.array(CallSchema).min(1).max(4).optional(),
      /** Its last words when that fight is won. */
      end: CallSchema.optional(),
      /** It is a thing of a quest as well: what it answers when the character used that object. It stands where its fight begins. */
      used: z.partialRecord(QuestObjectId, CallSchema).optional(),
    })
    .optional(),
  defeat: z.enum(TENANT_DEFEATS).optional(),
};
export type MobTenant = z.output<z.ZodObject<typeof MobTenantShape>>;

/**
 * `mob.fighters`: how much less damage it takes, the more fight it: damage ÷ (1 + the share of everybody but the strongest). Who counts: a player (no
 * bot) alive within `within_m` who has struck it in the last `within_s` and took a fair part in it (`fair_share`). So whoever comes late or falls changes it at once, and shares of loot
 * and experience stay what they are. A mark (`damage.hp_share`) is allowed to such a creature, too.
 */
export const MobFightersSchema = z
  .strictObject({
    /** Share a further fighter of this level adds; below the lowest level nothing, between two levels the lower one, above the last one the last. */
    by_level: z
      .record(z.string().regex(/^[1-9]\d*$/, 'must be a level'), z.number().min(0).max(2))
      .refine((shares) => Object.keys(shares).length > 0, { error: 'needs at least one level' }),
    /** So many count at most, the strongest of them included. */
    max: PositiveInt.min(2).max(10),
    within_m: Positive.max(60),
    within_s: Positive.max(60),
    /**
     * Who dealt less than this part of what the busiest one dealt in those seconds does not count: strangers must not make it tougher for somebody by
     * scratching it. Absent = every blow makes a fighter.
     */
    fair_share: z.number().gt(0).lt(1).optional(),
  })
  .superRefine(({ by_level }, ctx) => {
    // Object keys that are integers come in ascending order.
    const shares = Object.values(by_level);
    if (shares.some((share, i) => i > 0 && share < (shares[i - 1] as number)))
      ctx.addIssue({ code: 'custom', path: ['by_level'], message: 'must not fall with the level' });
  });
export type MobFighters = z.output<typeof MobFightersSchema>;
