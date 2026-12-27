/** R2.4 (ADR 0090, docs/modules/encounters.md): types of the `encounters` module. */

export const ENCOUNTERS_MODULE_ID = 'encounters';

/** `encounters.start` comes from a client (`actor` = the character), the others are the room's (actor null). */
export const ENCOUNTERS_COMMANDS = {
  /** `encounter_start {id}`. */
  start: 'encounters.start',
  /** Trusted: nobody is connected to the character now (`away`), or somebody is again. No-op without a fight. */
  away: 'encounters.away',
  /** Trusted: ends the fight of the character `cancelled` (left in a fight, maintenance). No-op without one. */
  cancel: 'encounters.cancel',
} as const;

export const ENCOUNTERS_SYSTEMS = {
  /** `pre_update` 12: where `ai.think` (10) decides for all other creatures. */
  lead: { id: 'encounters.lead', phase: 'pre_update', order: 12 },
} as const;

export interface EncounterStartPayload {
  id: string;
  /**
   * V1: the room has just read from the database that whoever asks belongs to the staff: he may wake an encounter that sleeps (`asleep`), without
   * any quest. Set by server code only, `encounter_start` has no such field.
   */
  staff?: true;
  /** How many characters of the same account fight or begin to now, absent = none. From the room: the simulation knows no accounts. */
  siblings?: number;
}
export interface EncounterAwayPayload {
  entity: number;
  away: boolean;
}
export interface EncounterCancelPayload {
  entity: number;
}

/**
 * `CommandResult.reason` codes of `encounters.start` in the order of the checks: the names of protocol `ENCOUNTER_REJECT_REASONS`
 * (guarded in the room adapter). A trusted command with an actor says `forbidden`, which never reaches a client.
 */
export const ENCOUNTERS_ERRORS = {
  invalid: 'invalid',
  unknown: 'unknown',
  dead: 'dead',
  sitting: 'sitting',
  in_combat: 'in_combat',
  too_far: 'too_far',
  running: 'running',
  not_needed: 'not_needed',
  busy: 'busy',
  account_busy: 'account_busy',
} as const;
export type EncountersError = (typeof ENCOUNTERS_ERRORS)[keyof typeof ENCOUNTERS_ERRORS];

/** How a fight ended (= protocol `ENCOUNTER_RESULTS`). */
export const SIM_ENCOUNTER_RESULTS = ['won', 'died', 'left', 'time', 'cancelled'] as const;
export type SimEncounterResult = (typeof SIM_ENCOUNTER_RESULTS)[number];

/** A running fight as its owner sees it, relative to now (`encounterStateOf`, protocol `encounter_state`). */
export interface EncounterView {
  id: string;
  mob: number;
  /** 1 = the first one. */
  phase: number;
  phases: number;
  remainingMs: number;
  /** Nobody strikes yet for so long, absent = the fight is on. */
  preludeMs?: number;
  hurried?: true;
}
