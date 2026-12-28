/**
 * R3 (docs/milestones/R3.md, ADR 0093): which button of a class is which skill now. Pure and one for all: the simulation asks it when a skill is
 * used, the client when it draws the bar. The bundle part `branches` and `__BRANCH_GUIDE__` are both good for it.
 *
 * P6 (docs/milestones/P6.md): the ranks behind the buttons. `ruleOf` says which rule a button has, `nextRankOf` what can be learned next.
 */
import {
  BRANCH_LIMITS,
  type Branch,
  type BranchAnswer,
  type BranchDeeper,
  type BranchRank,
  type BranchRule,
  type ClassBranches,
} from '@ronnage/content-schema';

/** The answer somebody plays with now (its own or a lent one) and how many of its buttons it has. */
export interface AnswerNow {
  readonly answer: BranchAnswer;
  /** 1 = the first button; the ranks behind the last button are rules (P6). */
  readonly rank: number;
}

/** The part of the content (or of the guide) these functions read; absent = no branches at all. */
export type BranchClasses =
  | {
      readonly classes: Readonly<Record<string, ClassBranches>>;
      /** P6: how many ranks players can learn, absent = the buttons only. */
      readonly open_ranks?: number | undefined;
    }
  | null
  | undefined;

function branchOf(
  branches: BranchClasses,
  classId: string,
  now: AnswerNow | null,
): Branch | undefined {
  if (!branches || !now || !Object.hasOwn(branches.classes, classId)) return undefined;
  return branches.classes[classId]?.[now.answer];
}

/** The buttons that are changed now, in the order of the ranks; empty without an answer or for a class without branches. */
export function changedPlaces(
  branches: BranchClasses,
  classId: string,
  now: AnswerNow | null,
): readonly BranchRank[] {
  return branchOf(branches, classId, now)?.ranks.slice(0, Math.max(0, now?.rank ?? 0)) ?? [];
}

/** What the button of the skill `place` is now: the form of the branch, else the skill itself. */
export function formOf(
  branches: BranchClasses,
  classId: string,
  now: AnswerNow | null,
  place: string,
): string {
  return changedPlaces(branches, classId, now).find((rank) => rank.place === place)?.form ?? place;
}

/** On which button the skill `form` lies now: the place it took, else its own id. */
export function placeOf(
  branches: BranchClasses,
  classId: string,
  now: AnswerNow | null,
  form: string,
): string {
  return changedPlaces(branches, classId, now).find((rank) => rank.form === form)?.place ?? form;
}

/** How many ranks players can learn: the switch of P6. */
export const openRanksOf = (branches: BranchClasses): number =>
  branches?.open_ranks ?? BRANCH_LIMITS.maxButtons;

/**
 * How much of an **own** rank counts now: one that is stored but not open (the switch was turned back) waits. A rank that staff lent itself counts whole,
 * so never ask this about a lent one.
 */
export const playedRank = (branches: BranchClasses, rank: number): number =>
  Math.min(rank, openRanksOf(branches));

/** A rank behind the buttons with its number. */
export interface DeeperRank extends BranchDeeper {
  readonly rank: number;
}

/** The ranks behind the buttons, each with its number; empty without an answer or for a branch that has none. Says nothing about the switch. */
export function deeperRanksOf(
  branches: BranchClasses,
  classId: string,
  now: AnswerNow | null,
): readonly DeeperRank[] {
  const deeper = branchOf(branches, classId, now)?.deeper ?? [];
  return deeper.map((one, i) => ({ ...one, rank: BRANCH_LIMITS.maxButtons + i + 1 }));
}

/**
 * The rule the button `form` has with this rank, null = none. `now` = what counts: the lent answer as it is, the own one with `playedRank`. Whoever has a
 * world or a store asks there (`ruleOf` of the module `branches`, `BranchStore.ruleOf`), they know which of the two it is.
 */
export function ruleIn(
  branches: BranchClasses,
  classId: string,
  now: AnswerNow | null,
  form: string,
): BranchRule | null {
  const deeper = deeperRanksOf(branches, classId, now).find((one) => one.form === form);
  return deeper && now && now.rank >= deeper.rank ? deeper.rule : null;
}

export interface NextRank {
  readonly rank: number;
  readonly sp: number;
  /** P6: from this level on; absent for a button (the level of the answer is enough). */
  readonly level?: number;
}

/** What the next rank costs; null = there is none, none that is open, or no answer yet. */
export function nextRankOf(
  branches: BranchClasses,
  classId: string,
  now: AnswerNow | null,
): NextRank | null {
  if (!now || now.rank >= openRanksOf(branches)) return null;
  const rank = now.rank + 1;
  const button = branchOf(branches, classId, now)?.ranks[now.rank];
  if (button) return button.sp === undefined ? null : { rank, sp: button.sp };
  const deeper = deeperRanksOf(branches, classId, now).find((one) => one.rank === rank);
  return deeper ? { rank, sp: deeper.sp, level: deeper.level } : null;
}
