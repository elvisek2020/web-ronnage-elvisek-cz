import {
  SIT_REJECT_REASONS,
  type SitChangeReason,
  type SitRejectedMessage,
  type SitRejectReason,
  type SitStateMessage,
} from '@ronnage/protocol';
import { REST_ERRORS } from '@ronnage/sim';

/**
 * M4.8 (ADR 0025, docs/milestones/M4.8.md §3.2, §8.2–§8.3): what the owner of a character learns
 * about its seated state. Pure; `ZoneRoom.sendSitState` calls `shouldSendSitState` after every
 * step with the sim's `restStateOf` and keeps the last sent message per binding (`sitSent`).
 */

/**
 * `sit_state {sitting, regenFactor, reason?}`. `regenFactor` is `balance.regen.sit_factor` (every
 * message, so the HUD never hard-codes it); `reason` only when the state changed (absent in the
 * state sent after spawn, takeover and reconnection).
 */
export function sitStateMessage(
  sitting: boolean,
  regenFactor: number,
  reason?: SitChangeReason,
): SitStateMessage {
  const message: SitStateMessage = { sitting, regenFactor };
  if (reason !== undefined) message.reason = reason;
  return message;
}

/**
 * Should the room send a `sit_state` after this step? Yes when nothing was sent to the current
 * client yet (`last === null`: after spawn, takeover, reconnection) or the seated state differs
 * from the last message. Sitting down and standing up inside one tick is therefore no message.
 */
export function shouldSendSitState(last: SitStateMessage | null, sitting: boolean): boolean {
  return last === null || last.sitting !== sitting;
}

/** Sim `rest.sit` refusal reason -> protocol reason (`invalid_actor`, payload, unknown -> `invalid`). */
export function sitRejectReasonOf(simReason: string): SitRejectReason {
  if (simReason === REST_ERRORS.dead) return 'dead';
  if (simReason === REST_ERRORS.in_combat) return 'in_combat';
  return 'invalid';
}

/** `sit_rejected {reason, i18nKey}` for a refused `rest.sit` (sim reason mapped, i18n key attached). */
export function sitRejectedMessage(simReason: string): SitRejectedMessage {
  const reason = sitRejectReasonOf(simReason);
  return { reason, i18nKey: SIT_REJECT_REASONS[reason].i18nKey };
}
