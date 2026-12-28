/**
 * P6 (docs/milestones/P6.md §3): whether the word of a rank IV to VI has something to work on. A rule on a button that never does what the rule waits for
 * would be bought for skill points and never happen, so `content:check` asks here. The shapes are `BRANCH_RULE_SCHEMAS`.
 */
import type {
  BranchRule,
  BranchRuleKind,
  BranchRuleOf,
  Skill,
  SkillEffect,
} from '@ronnage/content-schema';

export interface RuleSurroundings {
  /** The button the rule belongs to. */
  readonly button: Skill;
  /** Every button of the branch the content knows. */
  readonly forms: readonly Skill[];
}

/** What the rule misses, in words for whoever writes the content; null = it fits. */
type Fit<K extends BranchRuleKind> = (
  rule: BranchRuleOf<K>,
  around: RuleSurroundings,
) => string | null;

type EffectOf<K extends SkillEffect['kind']> = Extract<SkillEffect, { kind: K }>;
const effectsOf = <K extends SkillEffect['kind']>({ effects }: Skill, kind: K): EffectOf<K>[] =>
  effects.filter((effect): effect is EffectOf<K> => effect.kind === kind);

const needs = (has: boolean, what: string): string | null => (has ? null : `needs ${what}`);
const countsRunes = (skill: Skill): boolean =>
  effectsOf(skill, 'damage').some(({ per_rune }) => per_rune !== undefined);

export const RULE_FITS: { readonly [K in BranchRuleKind]: Fit<K> } = {
  held_readies: (_rule, { button }) =>
    needs(
      effectsOf(button, 'shield').some(({ holds }) => holds !== undefined),
      'a shield with `holds`',
    ),
  turned_pulled: (_rule, { button }) => needs(effectsOf(button, 'taunt').length > 0, 'a taunt'),
  returned_staggers: ({ from }, { button }) => {
    const [back] = effectsOf(button, 'damage').flatMap(({ per_absorbed }) => per_absorbed ?? []);
    if (!back) return 'needs damage with `per_absorbed`';
    return from > back.cap ? `never gives back ${from}: \`per_absorbed.cap\` is ${back.cap}` : null;
  },
  fallen_passes: (_rule, { button }) => needs(effectsOf(button, 'dot').length > 0, 'a dot'),
  comes_back: (_rule, { button }) =>
    needs(
      effectsOf(button, 'damage').length > 0 && effectsOf(button, 'interrupt').length > 0,
      'damage and an interrupt',
    ),
  fallen_renews: ({ most_s }, { button }) => {
    const lasts = effectsOf(button, 'buff').map(({ duration_s }) => duration_s);
    if (lasts.length === 0 || effectsOf(button, 'exposed').length === 0)
      return 'needs a buff and `exposed`';
    const longest = Math.max(...lasts);
    return most_s > longest ? null : `never lasts longer: the buff has ${longest} s already`;
  },
  stays_lit: (_rule, { button }) =>
    needs(button.ground?.friends === true, 'a ground with `friends`'),
  swallows_first: (_rule, { button }) =>
    needs(
      effectsOf(button, 'buff').some(({ area }) => area !== undefined),
      'a buff with an area',
    ),
  broken_staggers: (_rule, { button }) => needs(effectsOf(button, 'shield').length > 0, 'a shield'),
  full_jumps: (_rule, { button }) => needs(countsRunes(button), 'damage with `per_rune`'),
  next_cast_at_once: (_rule, { button }) =>
    needs(effectsOf(button, 'ready').length > 0, 'an effect `ready`'),
  one_rune_is_enough: (_rule, { button, forms }) =>
    needs(
      effectsOf(button, 'buff').length > 0 && forms.some(countsRunes),
      'a buff, and a button with `per_rune` in its branch',
    ),
};

/** What is wrong with the rule of this button; null = nothing. */
export function ruleMisfit(rule: BranchRule, around: RuleSurroundings): string | null {
  // The table has one entry for each kind, which TypeScript cannot follow through a union.
  const fit = RULE_FITS[rule.kind] as Fit<BranchRuleKind>;
  return fit(rule, around);
}

/** The skills a rule makes ready: they must belong to somebody of the branch, like those of an effect. */
export const readiedByRule = (rule: BranchRule): readonly string[] =>
  rule.kind === 'held_readies' ? rule.skills : [];
