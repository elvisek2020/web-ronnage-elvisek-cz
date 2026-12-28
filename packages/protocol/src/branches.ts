/**
 * R3 (docs/milestones/R3.md, ADR 0093): the answer to „Až se setmí, co uděláš?“ and the buttons it changes. Additive in v11.
 *
 * Nothing else on the wire knows of a branch: `skills {known}`, `cooldowns`, `skill_use`, `skill_rejected`, `skill_approach`, `hotbar` and
 * `hotbar_set` carry the id of the **place** (the old skill of the class). `cast`, `effects`, `combat_events`, `ground_mark` and
 * `PlayerState.casting` carry the **form**, because they say what is seen. Which form a place has now the client reads from
 * `__BRANCH_GUIDE__` and `branch_state` (`formOf` of @ronnage/shared).
 */
import { z } from 'zod';

/** Equal to `BRANCH_ANSWERS` of @ronnage/content-schema (a content-build test compares them). */
export const ANSWERS = ['stay', 'go'] as const;
export type Answer = (typeof ANSWERS)[number];
const AnswerSchema = z.enum(ANSWERS);

/** Wire limits (`BRANCH_LIMITS` of @ronnage/content-schema, the same test). Three buttons, then three rules (P6): what is open says the content. */
export const BRANCH_WIRE_LIMITS = { maxRanks: 6 } as const;
const Rank = z.number().int().min(1).max(BRANCH_WIRE_LIMITS.maxRanks);

/**
 * C->S `branch_choose {answer}`: at the old lamp, after both fights. The first answer is free, another one costs a candle. Answered by
 * `branch_state` or `branch_rejected`.
 */
export const BranchChooseSchema = z.strictObject({ answer: AnswerSchema });
export type BranchChooseMessage = z.output<typeof BranchChooseSchema>;

/** C->S `branch_learn {rank}`: the next button (from rank 4 on the next rule, P6) for its price in skill points; `rank` = the one the player saw the price of. Only in an open talk with whoever teaches it (`npc.answers`). */
export const BranchLearnSchema = z.strictObject({ rank: Rank.min(2) });
export type BranchLearnMessage = z.output<typeof BranchLearnSchema>;

/** One-spread maps for client-messages.ts. */
export const BRANCH_CLIENT_MESSAGE_SCHEMAS = {
  branch_choose: BranchChooseSchema,
  branch_learn: BranchLearnSchema,
} as const;
/** Both also draw from `INVENTORY_MUTATION_RATE_LIMIT` (inventory.ts). */
export const BRANCH_CLIENT_MESSAGE_RATE_LIMITS = {
  branch_choose: 1,
  branch_learn: 1,
} as const satisfies Record<keyof typeof BRANCH_CLIENT_MESSAGE_SCHEMAS, number>;

export const BRANCH_ACTIONS = ['choose', 'learn'] as const;
export type BranchAction = (typeof BRANCH_ACTIONS)[number];

/** Why a `branch_choose` or `branch_learn` was refused, in the order of the checks. */
export const BRANCH_REJECT_REASONS = {
  /** Malformed, or no controllable character. */
  invalid: { i18nKey: 'error.invalid_message' },
  /** The content has no trial (`branches.question`), or the character of this kind has no answers. */
  unavailable: { i18nKey: 'error.branch_unavailable' },
  /** Below `branches.level`; `learn` also after `not_next`: below the level of the rank (P6). */
  level: { i18nKey: 'error.branch_level' },
  dead: { i18nKey: 'error.branch_dead' },
  in_combat: { i18nKey: 'error.branch_in_combat' },
  /** A private fight runs, or something of the bag is on its way. */
  busy: { i18nKey: 'error.branch_busy' },
  /** `choose`: not at the lamp. */
  too_far: { i18nKey: 'error.branch_too_far' },
  /** `choose`: not both fights won yet, and the quest is not finished. */
  not_tried: { i18nKey: 'error.branch_not_tried' },
  /** `choose`: it is the answer already. */
  same_answer: { i18nKey: 'error.branch_same_answer' },
  /** `choose`: another answer without a candle in the bag. */
  no_candle: { i18nKey: 'error.branch_no_candle' },
  /** `learn`: no answer yet. */
  no_answer: { i18nKey: 'error.branch_no_answer' },
  /** `learn`: talks with nobody who teaches it, or stands too far from them. */
  no_teacher: { i18nKey: 'error.branch_no_teacher' },
  /** `learn`: this rank is known already, or it is not the next one. */
  not_next: { i18nKey: 'error.branch_not_next' },
  /** `learn`: not enough skill points. */
  no_sp: { i18nKey: 'error.branch_no_sp' },
  /** The database did not take it; nothing changed. */
  db_error: { i18nKey: 'error.branch_db_error' },
} as const satisfies Record<string, { i18nKey: string }>;
export type BranchRejectReason = keyof typeof BRANCH_REJECT_REASONS;

/** S->C `branch_rejected` (owner only). */
export interface BranchRejectedMessage {
  action: BranchAction;
  reason: BranchRejectReason;
  i18nKey: string;
}

/** Who lends an answer: a fight at the lamp (its first rank, until the fight ends), or staff to itself (until it leaves the zone). */
export const ANSWER_LENDERS = ['trial', 'staff'] as const;
export type AnswerLender = (typeof ANSWER_LENDERS)[number];

/**
 * S->C `branch_state` (owner only): after every `self`, before `skills`, unless there is nothing to say (no answer and none lent), and on
 * every change. After a `self` without one there is no answer.
 */
export const BranchStateSchema = z.strictObject({
  /** The own answer, null = none yet. */
  answer: AnswerSchema.nullable(),
  /** Ranks that are learned, 0 without an answer; also those the content has closed again (`open_ranks`). It stays when the answer changes. */
  rank: z.number().int().min(0).max(BRANCH_WIRE_LIMITS.maxRanks),
  /** Counts **instead** of the own answer as long as it is there. */
  lent: z.strictObject({ answer: AnswerSchema, rank: Rank, by: z.enum(ANSWER_LENDERS) }).optional(),
  /** Said after a `self` (or restored after a spawn), nothing happened just now: no flash. */
  again: z.literal(true).optional(),
});
export type BranchStateMessage = z.output<typeof BranchStateSchema>;

/** Client-side check (null = ignore the message). */
export function parseBranchState(value: unknown): BranchStateMessage | null {
  const parsed = BranchStateSchema.safeParse(value);
  if (!parsed.success) return null;
  const { answer, rank } = parsed.data;
  return (answer === null) === (rank === 0) ? parsed.data : null;
}

/** Extended by `ServerMessages` (server-messages.ts). */
export interface BranchServerMessages {
  branch_state: BranchStateMessage;
  branch_rejected: BranchRejectedMessage;
}

// --- staff (chat.ts, `gm_command`) ------------------------------------------------------------------------

/**
 * `answer {answer | null, rank?}` (gm and admin, own character only, the pattern of `super_mode`): lends the own character this answer with so
 * many ranks (absent = one, also the closed ones), `null` gives it back and `rank` means nothing. Audited first, never stored, gone when the character leaves the zone or the account loses its role.
 * → `branch_state`, then `gm_result ok`.
 */
export const ANSWER_GM_COMMAND_SCHEMAS = [
  z.strictObject({
    cmd: z.literal('answer'),
    answer: AnswerSchema.nullable(),
    rank: Rank.default(1),
  }),
] as const;
export const ANSWER_GM_COMMAND_NAMES = ['answer'] as const;
export type AnswerGmCommandName = (typeof ANSWER_GM_COMMAND_NAMES)[number];

/** The character is not (or no longer) in the zone, or its class has no answers. No level: the level of the old button counts. */
export const ANSWER_GM_REJECT_REASONS = {
  answer_unavailable: { i18nKey: 'ui.gm.result.answer_unavailable' },
} as const satisfies Record<string, { i18nKey: string }>;

/** Params `{answer: 'stay' | 'go' | 'none', rank}` (ICU select). */
export const ANSWER_GM_SUCCESS_KEYS = {
  answer: 'ui.gm.result.answer_lent',
} as const satisfies Record<AnswerGmCommandName, string>;
