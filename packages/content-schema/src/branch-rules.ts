/**
 * P6 (docs/milestones/P6.md, ADR 0093): the twelve words of the ranks IV to VI. A rank behind the buttons (`Branch.deeper`) adds **one rule** to a
 * button one has already. A rule is no other skill: id, picture, mana, cooldown and numbers of the button stay, and no word here has a place
 * for a percent on top of them. What each does exactly: docs/milestones/P6.md §3.
 */
import { z } from 'zod';
import { Positive, PositiveInt, SkillId } from './common';

/** Points of health a shield took. */
const FromPoints = PositiveInt.max(1000);
const StaggerS = Positive.max(3);
const WithinM = Positive.max(30);
/** The same shape as `DamageJumpSchema`; its file reads this one (by way of the encounters), so it cannot be imported. */
const Jump = z.strictObject({
  range_m: Positive.max(20),
  shares: z.array(z.number().gt(0).max(1)).min(1).max(4),
});

export const BRANCH_RULE_SCHEMAS = [
  /** The shield of the button took `from` points from the own body: `skills` are ready, once for each press. */
  z.strictObject({
    kind: z.literal('held_readies'),
    from: FromPoints,
    skills: z.array(SkillId).min(1).max(4),
  }),
  /** Ordinary enemies the taunt turned slide to `stop_m` before the caster; a gold cast is broken, a grey one stays. */
  z.strictObject({
    kind: z.literal('turned_pulled'),
    stop_m: Positive.max(5),
    speed_mps: Positive.max(30),
  }),
  /** The blow gave back at least `from` points: ordinary enemies it hit stagger. */
  z.strictObject({ kind: z.literal('returned_staggers'), from: FromPoints, stagger_s: StaggerS }),
  /** The wounded one falls: the `most` nearest within `within_m` that fight already and do not bleed get the wound. */
  z.strictObject({
    kind: z.literal('fallen_passes'),
    within_m: WithinM,
    most: PositiveInt.max(5),
  }),
  /** After the target the nearest one within `within_m` of it: `share` of the blow, and the same interruption. */
  z.strictObject({
    kind: z.literal('comes_back'),
    within_m: WithinM,
    share: z.number().gt(0).max(1),
  }),
  /** Somebody he fought falls while it lasts: it lasts its whole length again, at most `most_s` from the press. */
  z.strictObject({ kind: z.literal('fallen_renews'), most_s: Positive.max(30) }),
  /** Whoever a strike of the light has reached is reached by the later ones too, within `within_m` of the owner. */
  z.strictObject({ kind: z.literal('stays_lit'), within_m: WithinM }),
  /** The first auto-attack that hits somebody the button reached takes no health, as long as its effect lasts. */
  z.strictObject({ kind: z.literal('swallows_first') }),
  /** An ordinary enemy that takes the last point of any shield of hers staggers. */
  z.strictObject({ kind: z.literal('broken_staggers'), stagger_s: StaggerS }),
  /** The bolt counted all its runes: it goes on to more enemies that fight already. */
  z.strictObject({ kind: z.literal('full_jumps'), jump: Jump }),
  /** The next own skill with a cast time within `within_s` lands at once. */
  z.strictObject({ kind: z.literal('next_cast_at_once'), within_s: Positive.max(30) }),
  /** While the button lasts, one rune counts as all of them; none stays none. */
  z.strictObject({ kind: z.literal('one_rune_is_enough') }),
] as const;

export const BranchRuleSchema = z.discriminatedUnion('kind', BRANCH_RULE_SCHEMAS);
export type BranchRule = z.output<typeof BranchRuleSchema>;
export type BranchRuleKind = BranchRule['kind'];
/** The rule of one kind: `BranchRuleOf<'stays_lit'>`. */
export type BranchRuleOf<K extends BranchRuleKind> = Extract<BranchRule, { kind: K }>;
