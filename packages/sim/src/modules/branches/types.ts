/** R3 (docs/modules/branches.md, ADR 0093): types of the module `branches`. */
import type { BranchAnswer } from '@ronnage/content-schema';
import type { AnswerNow } from '@ronnage/shared';
import type { EntityId } from '../../core';

export const BRANCHES_MODULE_ID = 'branches';

export const BRANCHES_COMMANDS = {
  /** `branch_choose {answer}` and `branch_learn {rank}` of the client. */
  choose: 'branches.choose',
  learn: 'branches.learn',
  /** Trusted (actor null): the stored answer, right after the spawn. */
  restore: 'branches.restore',
  /** Trusted: staff lends itself an answer (`gm_command answer`), after the role check and the audit row. */
  lend: 'branches.lend',
} as const;

export interface BranchChoosePayload {
  answer: BranchAnswer;
}
export interface BranchLearnPayload {
  rank: number;
}
export interface BranchRestorePayload {
  entity: EntityId;
  answer: BranchAnswer;
  rank: number;
}
/** `answer: null` gives the lent one back (`rank` means nothing then). */
export interface BranchLendPayload {
  entity: EntityId;
  answer: BranchAnswer | null;
  rank: number;
}

/**
 * `CommandResult.reason` of `choose` and `learn`, in the order of the checks: the names of `BRANCH_REJECT_REASONS` of the protocol, the
 * server maps them one to one (a test compares them). `db_error` comes later, from the server.
 */
export const BRANCHES_ERRORS = {
  invalid: 'invalid',
  unavailable: 'unavailable',
  level: 'level',
  dead: 'dead',
  in_combat: 'in_combat',
  busy: 'busy',
  too_far: 'too_far',
  not_tried: 'not_tried',
  same_answer: 'same_answer',
  no_candle: 'no_candle',
  no_answer: 'no_answer',
  not_next: 'not_next',
  no_sp: 'no_sp',
} as const;
export type BranchesError = (typeof BRANCHES_ERRORS)[keyof typeof BRANCHES_ERRORS];

/** Who lends an answer; equal to `ANSWER_LENDERS` of the protocol. */
export type SimAnswerLender = 'trial' | 'staff';

/** What `branch_state` says. */
export interface BranchState {
  answer: BranchAnswer | null;
  rank: number;
  lent?: AnswerNow & { readonly by: SimAnswerLender };
}

/** Why the buttons are others now. Only `choose` and `learn` change what is stored. */
export type BranchChangeCause = 'restore' | 'choose' | 'learn' | SimAnswerLender;
