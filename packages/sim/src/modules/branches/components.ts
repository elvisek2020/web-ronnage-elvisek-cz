import type { BranchAnswer } from '@ronnage/content-schema';
import type { AnswerNow } from '@ronnage/shared';
import { defineComponent } from '../../core';

/**
 * R3: the answer of a character. Absent = none and none lent: the game as it is without branches. Owned by `branches`, others ask the queries.
 * Of the two lent ones the trial goes first; they lie over the own one and leave it as it is.
 */
export interface Branch {
  /** Stored with the character; `rank` stays when the answer changes, 0 without one. It may be more than what is open (`ruleOf`). */
  readonly answer: BranchAnswer | null;
  readonly rank: number;
  /** A fight at the lamp lends the first button of this answer. */
  readonly trial: BranchAnswer | null;
  /** Staff lent it to itself; gone with the entity. */
  readonly staff: AnswerNow | null;
}
export const Branch = defineComponent<Branch>('branches.branch');
