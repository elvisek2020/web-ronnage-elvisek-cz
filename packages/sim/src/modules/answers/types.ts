import type { BranchAnswer } from '@ronnage/content-schema';

export const ANSWERS_MODULE_ID = 'answers';

export const ANSWERS_COMMANDS = {
  /** `branch_choose {answer}` of the client. */
  choose: 'answers.choose',
  /** `branch_learn {rank}` of the client. */
  learn: 'answers.learn',
} as const;

export interface AnswerChoosePayload {
  answer: BranchAnswer;
}
export interface AnswerLearnPayload {
  rank: number;
}

/**
 * `CommandResult.reason` in the order of the checks: the names of `BRANCH_REJECT_REASONS` of the protocol, the server maps them one to one (a test
 * compares them). `db_error` comes later, as `answers.failed`.
 */
export const ANSWERS_ERRORS = {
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
  no_teacher: 'no_teacher',
  not_next: 'not_next',
  no_sp: 'no_sp',
} as const;
export type AnswersError = (typeof ANSWERS_ERRORS)[keyof typeof ANSWERS_ERRORS];
