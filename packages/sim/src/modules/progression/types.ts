/** Module id of `progression` (M4). */
export const PROGRESSION_MODULE_ID = 'progression';

export const PROGRESSION_COMMANDS = {
  /** D1: = protocol `party_step`, the actor is the asking character. */
  step: 'progression.step',
} as const;

export interface StepPayload {
  /** Number of the friend in the own bond (`PartyMemberView.member`), null = the own strength again. */
  member: number | null;
}
