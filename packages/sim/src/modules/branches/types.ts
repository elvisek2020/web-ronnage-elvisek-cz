/** R3 (docs/modules/branches.md, ADR 0093): types of the module `branches`. */
import type { BranchAnswer } from '@ronnage/content-schema';
import type { AnswerNow } from '@ronnage/shared';
import type { EntityId } from '../../core';

export const BRANCHES_MODULE_ID = 'branches';

export const BRANCHES_COMMANDS = {
  /** Trusted (actor null): the stored answer, right after the spawn. */
  restore: 'branches.restore',
  /** Trusted: staff lends itself an answer (`gm_command answer`), after the role check and the audit row. */
  lend: 'branches.lend',
} as const;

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

/** `CommandResult.reason` of the trusted commands; what a client may hear is in the module `answers`. */
export const BRANCHES_ERRORS = { invalid: 'invalid', unavailable: 'unavailable' } as const;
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
