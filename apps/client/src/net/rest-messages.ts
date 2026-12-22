/**
 * M4.8 (docs/milestones/M4.8.md §3.2, ADR 0025): shape checks of the S→C `sit_state` and
 * `sit_rejected` (the server is trusted, but a bad message must not crash the client). Extra fields
 * are dropped; texts always come from the protocol table, never from the wire.
 */
import {
  SIT_CHANGE_REASONS,
  SIT_REJECT_REASONS,
  type SitChangeReason,
  type SitRejectReason,
  type SitRejectedMessage,
  type SitStateMessage,
} from '@ronnage/protocol';

/**
 * Sanity bound of `sit_state.regenFactor` (content `balance.regen.sit_factor` is validated to
 * 1–10 by the content schema); anything outside is a malformed message.
 */
const MAX_REGEN_FACTOR = 10;

function isChangeReason(value: unknown): value is SitChangeReason {
  return typeof value === 'string' && (SIT_CHANGE_REASONS as readonly string[]).includes(value);
}

/**
 * A valid `sit_state`, or null. `regenFactor` must be a finite number ≥ 1 (and sane); an unknown
 * `reason` is dropped (the state itself still counts).
 */
export function toSitState(value: unknown): SitStateMessage | null {
  if (typeof value !== 'object' || value === null) return null;
  const { sitting, regenFactor, reason } = value as Record<string, unknown>;
  if (typeof sitting !== 'boolean') return null;
  if (
    typeof regenFactor !== 'number' ||
    !Number.isFinite(regenFactor) ||
    regenFactor < 1 ||
    regenFactor > MAX_REGEN_FACTOR
  ) {
    return null;
  }
  const message: SitStateMessage = { sitting, regenFactor };
  if (isChangeReason(reason)) message.reason = reason;
  return message;
}

/** A valid `sit_rejected`, or null; unknown reasons fall back to `invalid`. */
export function toSitRejected(value: unknown): SitRejectedMessage | null {
  if (typeof value !== 'object' || value === null) return null;
  const { reason } = value as Record<string, unknown>;
  const known: SitRejectReason =
    typeof reason === 'string' && Object.hasOwn(SIT_REJECT_REASONS, reason)
      ? (reason as SitRejectReason)
      : 'invalid';
  return { reason: known, i18nKey: SIT_REJECT_REASONS[known].i18nKey };
}
