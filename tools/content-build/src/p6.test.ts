/** P6 (docs/milestones/P6.md): the ranks IV to VI as they are shipped, asleep, and the shapes that mean nothing. */
import { resolve } from 'node:path';
import {
  BRANCH_ANSWERS,
  BRANCH_RULE_SCHEMAS,
  type Branch,
  branchGuideOf,
  BranchRuleSchema,
  type ContentBundle,
} from '@ronnage/content-schema';
import { nextRankOf, openRanksOf, ruleIn } from '@ronnage/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { ruleMisfit } from './branch-rules';
import { checkContent } from './index';

let bundle: ContentBundle;
let branches: Branch[];
beforeAll(async () => {
  const result = await checkContent(resolve(import.meta.dirname, '../../../content'));
  if (!result.ok) throw new Error(JSON.stringify(result.issues.slice(0, 5)));
  ({ bundle } = result);
  branches = Object.values(bundle.branches!.classes).flatMap((one) =>
    BRANCH_ANSWERS.map((answer) => one[answer]),
  );
});

describe('what is shipped', () => {
  it('sleeps: after the third button there is nothing for anybody, in the simulation and in the client', () => {
    for (const source of [bundle.branches, branchGuideOf(bundle.branches)]) {
      expect(openRanksOf(source)).toBe(3);
      for (const classId of Object.keys(bundle.classes))
        for (const answer of BRANCH_ANSWERS) {
          expect(nextRankOf(source, classId, { answer, rank: 2 })).toMatchObject({ rank: 3 });
          expect(nextRankOf(source, classId, { answer, rank: 3 })).toBeNull();
        }
    }
  });

  it('three rules for each branch, every word once, the same levels and prices', () => {
    const { max_level } = bundle.balance.xp_curve;
    for (const { deeper, id, ranks } of branches) {
      expect(
        deeper!.map(({ form }) => form),
        id,
      ).toEqual(ranks.map(({ form }) => form));
      expect(
        deeper!.map(({ level, sp }) => [level, sp]),
        id,
      ).toEqual([
        [21, 30_000],
        [22, 45_000],
        [23, 60_000],
      ]);
      expect(deeper!.at(-1)!.level).toBeLessThanOrEqual(max_level);
    }
    const used = branches.flatMap(({ deeper }) => deeper!.map(({ rule }) => rule.kind));
    const words = BRANCH_RULE_SCHEMAS.map(({ shape }) => shape.kind.value);
    expect([...used].sort()).toEqual([...words].sort());
    expect(new Set(used).size).toBe(12);
  });

  it('Naplno of the warden and of the mage is one skill with two rules', () => {
    const ruleOf = (classId: string) =>
      ruleIn(bundle.branches, classId, { answer: 'go', rank: 6 }, 'skill.all_in')?.kind;
    expect(ruleOf('class.warden')).toBe('fallen_renews');
    expect(ruleOf('class.rune_mage')).toBe('one_rune_is_enough');
  });
});

describe('a word and its button', () => {
  it('each fits the button it is shipped with, and only one that does what it waits for', () => {
    const fitting: Record<string, string[]> = {};
    for (const { deeper } of branches)
      for (const { form, rule } of deeper!)
        for (const { ranks } of branches) {
          const forms = ranks.map((rank) => bundle.skills[rank.form]!);
          for (const button of forms) {
            const isOwn = button.id === form && ranks.some((rank) => rank.form === form);
            if (ruleMisfit(rule, { button, forms }) === null)
              (fitting[rule.kind] ??= []).push(button.id.slice('skill.'.length));
            else if (isOwn) (fitting[rule.kind] ??= []).push(`not ${button.id}`);
          }
        }
    expect(fitting).toEqual({
      held_readies: ['brace'],
      turned_pulled: ['come_here'],
      returned_staggers: ['give_back'],
      fallen_passes: ['open_wound'],
      comes_back: ['thrown_shield'],
      // One skill in two branches.
      fallen_renews: ['all_in', 'all_in'],
      stays_lit: ['light_circle'],
      swallows_first: ['ward_all'],
      broken_staggers: ['brace', 'light_circle', 'lend_light'],
      full_jumps: ['lightning'],
      next_cast_at_once: ['come_here', 'write_again'],
      // The warden has it, too, but no runes: `not` is his Naplno.
      one_rune_is_enough: ['not skill.all_in', 'all_in'],
    });
  });

  it('a number that can never be reached is no rule', () => {
    const [giveBack, allIn] = [bundle.skills['skill.give_back']!, bundle.skills['skill.all_in']!];
    const misfit = (button: typeof allIn, rule: Parameters<typeof ruleMisfit>[0]) =>
      ruleMisfit(rule, { button, forms: [button] });
    expect(misfit(giveBack, { kind: 'returned_staggers', from: 160, stagger_s: 1 })).toBeNull();
    expect(misfit(giveBack, { kind: 'returned_staggers', from: 161, stagger_s: 1 })).toBe(
      'never gives back 161: `per_absorbed.cap` is 160',
    );
    expect(misfit(allIn, { kind: 'fallen_renews', most_s: 8 })).toBe(
      'never lasts longer: the buff has 8 s already',
    );
  });
});

describe('the words of the rules', () => {
  it('a rule has its own words and none for a percent on top', () => {
    const fits = (rule: object) => BranchRuleSchema.safeParse(rule).success;
    expect(fits({ kind: 'swallows_first' })).toBe(true);
    for (const bad of [
      { kind: 'swallows_first', power: 1.1 },
      { kind: 'returned_staggers', from: 40, stagger_s: 4 },
      { kind: 'comes_back', within_m: 8, share: 1.5 },
      { kind: 'fallen_passes', within_m: 8, most: 0 },
      { kind: 'stronger', percent: 10 },
    ])
      expect(fits(bad), JSON.stringify(bad)).toBe(false);
  });
});
