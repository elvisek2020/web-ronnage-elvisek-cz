/**
 * R2.4 (docs/milestones/R2.md, part "R2.4"): a fight that belongs to one character. Additive in v11. The creature, its marks, its effects
 * and its numbers come by the ordinary messages and the state, but only to whom it belongs; here is what they do not say.
 */
import { z } from 'zod';
import { SIT_STAND_FIRST_I18N_KEY } from './rest';

/** Wire limits (`ENCOUNTER_LIMITS` of @ronnage/content-schema, a content-build test keeps both in step). */
export const ENCOUNTER_WIRE_LIMITS = {
  /** `encounter.*` ids. */
  maxIdLength: 64,
  maxPhases: 5,
} as const;

const EncounterRef = z
  .string()
  .max(ENCOUNTER_WIRE_LIMITS.maxIdLength)
  .regex(/^encounter\.[a-z0-9]+(?:_[a-z0-9]+)*$/);

/** C->S `encounter_start {id}`: at the object of the encounter. Answered by `encounter_state` or `encounter_rejected`. */
export const EncounterStartSchema = z.strictObject({ id: EncounterRef });
export type EncounterStartMessage = z.output<typeof EncounterStartSchema>;

/** One-spread maps for client-messages.ts. */
export const ENCOUNTER_CLIENT_MESSAGE_SCHEMAS = { encounter_start: EncounterStartSchema } as const;
export const ENCOUNTER_CLIENT_MESSAGE_RATE_LIMITS = {
  encounter_start: 1,
} as const satisfies Record<keyof typeof ENCOUNTER_CLIENT_MESSAGE_SCHEMAS, number>;

/** Why an `encounter_start` was refused, in the order of the checks. */
export const ENCOUNTER_REJECT_REASONS = {
  /** Malformed, or no controllable character. */
  invalid: { i18nKey: 'error.invalid_message' },
  /** No such encounter in the zone. */
  unknown: { i18nKey: 'error.encounter_unknown' },
  dead: { i18nKey: 'error.encounter_dead' },
  sitting: { i18nKey: SIT_STAND_FIRST_I18N_KEY },
  in_combat: { i18nKey: 'error.encounter_in_combat' },
  /** Farther from the object than its `use_radius_m`. */
  too_far: { i18nKey: 'error.encounter_too_far' },
  /** One of the character runs already. */
  running: { i18nKey: 'error.encounter_running' },
  /** No quest and no contract of the character waits for it now. */
  not_needed: { i18nKey: 'error.encounter_not_needed' },
  /** `max_running` others fight now. */
  busy: { i18nKey: 'error.encounter_busy' },
  /** Other characters of the same account fight already (`ENCOUNTER_LIMITS.maxPerAccount`). */
  account_busy: { i18nKey: 'error.encounter_account_busy' },
} as const satisfies Record<string, { i18nKey: string }>;
export type EncounterRejectReason = keyof typeof ENCOUNTER_REJECT_REASONS;

/** S->C `encounter_rejected` (owner only). */
export interface EncounterRejectedMessage {
  id: string;
  reason: EncounterRejectReason;
  i18nKey: string;
}

/**
 * How it ended: `won`; `died` = the character fell; `left` = it went out of the arena or through a portal; `time` = `limit_s` is
 * over; `cancelled` = the server ended it (lost for longer than `absent_s`, maintenance, staff).
 */
export const ENCOUNTER_RESULTS = ['won', 'died', 'left', 'time', 'cancelled'] as const;
export type EncounterResult = (typeof ENCOUNTER_RESULTS)[number];

/**
 * S->C `encounter_state` (owner only): when it begins, with every phase, when the pauses get shorter, when it ends, and after every
 * `self` while it runs. After an end nothing more comes; without one after `self` there is none.
 */
export const EncounterStateSchema = z.strictObject({
  id: EncounterRef,
  /** Entity of the creature; it may come into sight a moment later. */
  mob: z.number().int().positive(),
  /** 1 = the first phase of the guide (`__ENCOUNTER_GUIDE__`). */
  phase: z.number().int().min(1).max(ENCOUNTER_WIRE_LIMITS.maxPhases),
  phases: z.number().int().min(1).max(ENCOUNTER_WIRE_LIMITS.maxPhases),
  /** Until the creature sits down again. */
  remainingMs: z.number().int().nonnegative(),
  /** Nobody strikes yet for so long (`prelude_s`), absent = the fight is on. */
  preludeMs: z.number().int().positive().optional(),
  /** The pauses between the marks are shorter now. */
  hurried: z.literal(true).optional(),
  /** It is over. */
  result: z.enum(ENCOUNTER_RESULTS).optional(),
});
export type EncounterStateMessage = z.output<typeof EncounterStateSchema>;

/**
 * S->C `encounter_fighters`: who **else** in sight of the client fights something it does not see (the shimmer around them). The whole
 * list, whenever it changes and after every `self` unless it is empty; it never says what they fight.
 */
export const EncounterFightersSchema = z.strictObject({
  /** Entities of characters, ascending. */
  entities: z.array(z.number().int().positive()).max(64),
});
export type EncounterFightersMessage = z.output<typeof EncounterFightersSchema>;

/** Client-side checks (null = ignore the message). */
export function parseEncounterState(value: unknown): EncounterStateMessage | null {
  const parsed = EncounterStateSchema.safeParse(value);
  return parsed.success && parsed.data.phase <= parsed.data.phases ? parsed.data : null;
}
export function parseEncounterFighters(value: unknown): EncounterFightersMessage | null {
  const parsed = EncounterFightersSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** Extended by `ServerMessages` (server-messages.ts). */
export interface EncounterServerMessages {
  encounter_state: EncounterStateMessage;
  encounter_rejected: EncounterRejectedMessage;
  encounter_fighters: EncounterFightersMessage;
}
