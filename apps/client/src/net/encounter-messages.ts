/** R2.4: shape checks of the private fights (packages/protocol/src/encounters.ts). Null = ignore the message. */
import {
  ENCOUNTER_REJECT_REASONS,
  parseEncounterFighters,
  parseEncounterState,
  type EncounterFightersMessage,
  type EncounterRejectedMessage,
  type EncounterRejectReason,
  type EncounterStateMessage,
} from '@ronnage/protocol';

export const toEncounterState = (value: unknown): EncounterStateMessage | null =>
  parseEncounterState(value);

export const toEncounterFighters = (value: unknown): EncounterFightersMessage | null =>
  parseEncounterFighters(value);

/** An unknown reason counts as `invalid`; the text always comes from the table of the protocol. */
export function toEncounterRejected(value: unknown): EncounterRejectedMessage | null {
  if (typeof value !== 'object' || value === null) return null;
  const { id, reason } = value as Record<string, unknown>;
  if (typeof id !== 'string') return null;
  const known: EncounterRejectReason =
    typeof reason === 'string' && Object.hasOwn(ENCOUNTER_REJECT_REASONS, reason)
      ? (reason as EncounterRejectReason)
      : 'invalid';
  return { id, reason: known, i18nKey: ENCOUNTER_REJECT_REASONS[known].i18nKey };
}
