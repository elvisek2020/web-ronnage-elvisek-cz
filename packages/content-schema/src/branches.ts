/**
 * R3 (docs/milestones/R3.md, ADR 0093): `content/branches.yaml` → the OPTIONAL bundle part `branches`. After the trial a character says
 * its answer, and the answer is a branch: one to three buttons of the class become other ones. A branch adds no button and no passive
 * number, and whoever has no answer plays the game as it is without this file.
 *
 * Words used everywhere: the **answer** (`stay` | `go`), its **rank** (how many buttons are learned, 0 = no answer yet), the **place** = the
 * skill of the class whose button changes (bar, `skills {known}` and cooldowns keep its id) and the **form** = the skill it is now.
 *
 * P6 (docs/milestones/P6.md): behind the buttons come the **deeper** ranks, each one more **rule** (`branch-rules.ts`) for the button of the same number.
 * `open_ranks` is the switch: as long as it is 3 nobody can learn or hears of them.
 */
import { z } from 'zod';
import { BranchRuleSchema } from './branch-rules';
import { ClassId, contentId, I18nKey, ItemId, PositiveInt, QuestId, SkillId } from './common';

/** The two answers to „Až se setmí, co uděláš?“. Equal to `ANSWERS` of @ronnage/protocol (a content-build test compares them). */
export const BRANCH_ANSWERS = ['stay', 'go'] as const;
export const BranchAnswerSchema = z.enum(BRANCH_ANSWERS);
export type BranchAnswer = z.output<typeof BranchAnswerSchema>;

export const BRANCH_LIMITS = {
  /** Ranks of one branch, buttons and rules; the wire (`BRANCH_WIRE_LIMITS`) and the DB check `character_answer_rank_ck` know the same number. */
  maxRanks: 6,
  /** Ranks that change a button. */
  maxButtons: 3,
  /** Only the first skills of a class change: they lie on page one of every default bar, where somebody looks in a fight. */
  firstPagePlaces: 8,
} as const;

export const BranchId = contentId('branch');

export const BranchRankSchema = z.strictObject({
  /** The skill of the class whose button changes. */
  place: SkillId,
  /** What it is with this rank; listed by no class. */
  form: SkillId,
  /** Its price in skill points; the first rank comes with the answer and has none. */
  sp: PositiveInt.optional(),
});
export type BranchRank = z.output<typeof BranchRankSchema>;

/** P6: a rank behind the buttons: one more rule for one of them. */
export const BranchDeeperSchema = z.strictObject({
  /** The button it belongs to: the form of the rank with the same number (`deeper[i].form` = `ranks[i].form`). */
  form: SkillId,
  /** From this level on it can be learned. */
  level: PositiveInt,
  sp: PositiveInt,
  /** „Nabitá Opora“, and what it does in one sentence. */
  name_key: I18nKey,
  desc_key: I18nKey,
  rule: BranchRuleSchema,
});
export type BranchDeeper = z.output<typeof BranchDeeperSchema>;

export const BranchSchema = z
  .strictObject({
    id: BranchId,
    /** „Hradba“, and one sentence about it. */
    name_key: I18nKey,
    desc_key: I18nKey,
    /** Rank 1 first. A character of rank n has the first n of them. */
    ranks: z.array(BranchRankSchema).min(1).max(BRANCH_LIMITS.maxButtons),
    /**
     * P6: the ranks after them, one for every button and in their order: rank 4 is the first one. Only behind all three buttons, so that `open_ranks: 3`
     * closes them for every class (content-build). Absent = the ranks end with the buttons.
     */
    deeper: z.array(BranchDeeperSchema).min(1).max(BRANCH_LIMITS.maxButtons).optional(),
  })
  .superRefine(({ ranks }, ctx) => {
    const issue = (path: PropertyKey[], message: string) =>
      ctx.addIssue({ code: 'custom', path: ['ranks', ...path], message });
    ranks.forEach(({ place, form, sp }, i) => {
      if ((sp === undefined) !== (i === 0))
        issue([i, 'sp'], 'the first rank comes with the answer, every later one has a price');
      if (ranks.findIndex((rank) => rank.place === place) !== i)
        issue([i, 'place'], `"${place}" changes twice`);
      if (ranks.findIndex((rank) => rank.form === form) !== i)
        issue([i, 'form'], `"${form}" stands twice`);
    });
  });
export type Branch = z.output<typeof BranchSchema>;

export const ClassBranchesSchema = z.strictObject({ stay: BranchSchema, go: BranchSchema });
export type ClassBranches = z.output<typeof ClassBranchesSchema>;

export const BranchesContentSchema = z.strictObject({
  /** From this level on somebody may answer; every form has it as its `level_required`. */
  level: PositiveInt,
  /**
   * How a character gets to its answer: the quest with the objective `answer`, and the thing another answer costs. Absent = the trial
   * is not in the game: nobody can answer, only staff may lend itself a branch (`gm_command answer`).
   */
  question: z.strictObject({ quest: QuestId, candle: ItemId }).optional(),
  /**
   * P6: how many ranks a player can learn. Nobody hears of the ones above it, and a stored one above it does nothing until it is open; staff may
   * lend itself all of them. Absent = the buttons only (`BRANCH_LIMITS.maxButtons`).
   */
  open_ranks: PositiveInt.max(BRANCH_LIMITS.maxRanks).optional(),
  /** Every class of the content (content-build). */
  classes: z.record(ClassId, ClassBranchesSchema),
});
export type BranchesContent = z.output<typeof BranchesContentSchema>;
