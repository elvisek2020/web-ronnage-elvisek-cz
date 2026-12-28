/**
 * P6 (docs/milestones/P6.md §5.3): the words of a rule behind a button of the own answer: „Nabitá Opora: …“ and under it what the content says in numbers
 * (`ui.answers.rule_<kind>`). Pure.
 */
import type { BranchDeeper, BranchRule } from '@ronnage/content-schema';
import type { MessageParams } from '../i18n/translator';
import type { SkillTextTranslate } from './skill-text';

/** What a line needs: the content of a branch has it as it is, a lesson by the names of the client. */
export type RuleWords = Pick<BranchDeeper, 'name_key' | 'desc_key' | 'rule'>;

const percent = (share: number) => Math.round(share * 100);

function numbersOf(rule: BranchRule, t: SkillTextTranslate): MessageParams {
  switch (rule.kind) {
    case 'held_readies':
      return { points: rule.from, skills: rule.skills.map((id) => t(`${id}.name`)).join(', ') };
    case 'returned_staggers':
      return { points: rule.from, seconds: rule.stagger_s };
    case 'fallen_passes':
    case 'stays_lit':
      return { meters: rule.within_m };
    case 'comes_back':
      return { percent: percent(rule.share), meters: rule.within_m };
    case 'fallen_renews':
      return { most: rule.most_s };
    case 'broken_staggers':
      return { seconds: rule.stagger_s };
    case 'full_jumps':
      return { percent: percent(rule.jump.shares[0] ?? 0), meters: rule.jump.range_m };
    case 'next_cast_at_once':
      return { seconds: rule.within_s };
    case 'turned_pulled':
    case 'swallows_first':
    case 'one_rune_is_enough':
      return {};
  }
}

/** „Nabitá Opora: Když Opora hodně zadrží, máš hned zase Odvetu.“ */
export const ruleSentence = (
  { name_key, desc_key }: Pick<RuleWords, 'name_key' | 'desc_key'>,
  t: SkillTextTranslate,
): string => `${t(name_key)}: ${t(desc_key)}`;

/** Both lines of a tooltip; none without a rule. */
export function ruleLines(words: RuleWords | null | undefined, t: SkillTextTranslate): string[] {
  if (!words) return [];
  const { rule } = words;
  return [ruleSentence(words, t), t(`ui.answers.rule_${rule.kind}`, numbersOf(rule, t))];
}
