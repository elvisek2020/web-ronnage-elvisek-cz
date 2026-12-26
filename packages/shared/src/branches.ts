/**
 * R3 (docs/milestones/R3.md, ADR 0093): which button of a class is which skill now. Pure and one for all: the simulation asks it when a skill is
 * used, the client when it draws the bar. The bundle part `branches` and `__BRANCH_GUIDE__` are both good for `classes`.
 */
import type { BranchAnswer, BranchRank, ClassBranches } from '@ronnage/content-schema';

/** The answer somebody plays with now (its own or a lent one) and how many of its buttons it has. */
export interface AnswerNow {
  readonly answer: BranchAnswer;
  /** 1 = the first button. */
  readonly rank: number;
}

/** The part of the content (or of the guide) these functions read; absent = no branches at all. */
export type BranchClasses =
  { readonly classes: Readonly<Record<string, ClassBranches>> } | null | undefined;

/** The buttons that are changed now, in the order of the ranks; empty without an answer or for a class without branches. */
export function changedPlaces(
  branches: BranchClasses,
  classId: string,
  now: AnswerNow | null,
): readonly BranchRank[] {
  if (!branches || !now || !Object.hasOwn(branches.classes, classId)) return [];
  return branches.classes[classId]?.[now.answer].ranks.slice(0, Math.max(0, now.rank)) ?? [];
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

/** What the next rank costs; null = there is none (or no answer yet). */
export function nextRankOf(
  branches: BranchClasses,
  classId: string,
  now: AnswerNow | null,
): { rank: number; sp: number } | null {
  if (!branches || !now || !Object.hasOwn(branches.classes, classId)) return null;
  const next = branches.classes[classId]?.[now.answer].ranks[now.rank];
  return next?.sp === undefined ? null : { rank: now.rank + 1, sp: next.sp };
}
