/**
 * D1 (docs/milestones/D1.md, ADR 0099): `balance.party`, the numbers of „Družina“, a bond of up to three without a leader. Optional: absent or
 * `enabled: false` = nobody can go with anybody, and the game is exactly the one without it. `meet` and `calls` can be left out on their own.
 */
import { z } from 'zod';
import { Positive, PositiveInt, Probability } from './common';

/** Bounds shared with the wire (`PARTY_WIRE_LIMITS` of @ronnage/protocol, a content-build test keeps both in step). */
export const PARTY_LIMITS = { maxMembers: 5 } as const;

const Seconds = PositiveInt.max(3600);

export const PartyRulesSchema = z
  .strictObject({
    enabled: z.boolean(),
    /** Most characters of one bond. Every fight of the game is built for one to three. */
    max: z.number().int().min(2).max(PARTY_LIMITS.maxMembers),
    invite: z.strictObject({
      /** How long the card waits for an answer. */
      answer_s: Seconds,
      /** Invitations of one account in `window_s`; a guest has fewer, because he can come back as somebody else. */
      per_window: PositiveInt.max(60),
      guest_per_window: PositiveInt.max(60),
      window_s: Seconds,
      /** So many „Teď ne“ in a row silence the invitations of the account for `silence_s`. */
      refusals: PositiveInt.max(10),
      silence_s: Seconds,
      /** So many cards in a row one person did not answer: the account asks this one nothing for `silence_s`. */
      unanswered: PositiveInt.max(10),
    }),
    /** Whoever left the game keeps his place for so long. */
    away_s: Seconds,
    /** After a restart of the server: two who name each other within so long are together again. */
    again_s: Seconds,
    /** … and for so long the client remembers with whom. */
    remember_s: Seconds,
    /** Who had a hand in a kill: struck, was struck, turned the creature, healed or shielded one who fought it in the last `within_s`, and stands near. */
    hand: z.strictObject({
      /** = `credit_radius_m` of the quests (content-build). */
      radius_m: Positive.max(200),
      within_s: Seconds,
    }),
    reward: z.strictObject({
      /** Experience of an ordinary creature of a level: `ordinary_xp × level ^ ordinary_exponent`, the ladder of the bible of the world. */
      ordinary_xp: Positive.max(1000),
      ordinary_exponent: Positive.max(3),
      /** A creature counts at most as one of the own level and so many. */
      above_own_level: z.number().int().nonnegative().max(20),
      /** Share for one, two, three … with a hand; one number for each of `max`. */
      by_hands: z.array(Probability).min(2).max(PARTY_LIMITS.maxMembers),
      /**
       * Carried: another member with a hand has a body more than `times` the ground of the paid one (his level and `above`, or the level of the creature when that is
       * higher). Above it the pay falls as the ladder of `ordinary_xp` rises, never below `least`.
       */
      carried: z.strictObject({
        above: z.number().int().nonnegative().max(20),
        times: z.number().min(1).max(5),
        least: Probability,
      }),
      /** In step, for a kill with a hand of the friend: this share of an ordinary creature of the own real level … */
      in_step_share: Probability,
      /** … times what the creature is worth to the level of the body (1 = an ordinary one at the end of its reach), at most so much. */
      in_step_worth_max: Positive.max(20),
    }),
    loot: z.strictObject({
      /** A wearable piece goes to the next one whose class wears it and who lacks at most so many levels. */
      wear_above_level: z.number().int().nonnegative().max(20),
    }),
    /** „Srovnat krok“. */
    step: z.strictObject({
      /** The friend may be so far away; farther, or gone for `gone_s`, and the own strength comes back after the fight. */
      range_m: Positive.max(500),
      gone_s: Seconds,
    }),
    /** „Sejít se“. */
    meet: z
      .strictObject({
        channel_s: Positive.max(60),
        cooldown_s: Seconds,
        /** Whoever stands so near goes the few steps himself. */
        near_m: Positive.max(500),
      })
      .optional(),
    /** Calls instead of typing: `burst` at once, then one every `every_s`; „Sem!“ stays on the maps for `mark_s`. */
    calls: z
      .strictObject({ every_s: Positive.max(60), burst: PositiveInt.max(10), mark_s: Seconds })
      .optional(),
  })
  .superRefine(({ max, reward: { by_hands } }, ctx) => {
    const wrong = (message: string) =>
      ctx.addIssue({ code: 'custom', path: ['reward', 'by_hands'], message });
    if (by_hands.length !== max) wrong(`needs one share for each of the ${max} members`);
    if (by_hands[0] !== 1) wrong('one alone gets everything: the first share is 1');
    if (by_hands.some((share, i) => i > 0 && share > by_hands[i - 1]!))
      wrong('nobody gets more because one more helped');
  });
export type PartyRules = z.output<typeof PartyRulesSchema>;
