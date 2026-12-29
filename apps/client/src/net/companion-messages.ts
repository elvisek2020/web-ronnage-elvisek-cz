/** D2 (ADR 0100): shape checks of the companion (packages/protocol/src/companions.ts). Null = ignore the message. */
import {
  COMPANION_ORDERS,
  COMPANION_REJECT_REASONS,
  parseCompanionBody,
  parseCompanionBrought,
  parseCompanionFood,
  parseCompanionPebble,
  parseCompanionState,
  type CompanionBodyMessage,
  type CompanionBroughtMessage,
  type CompanionFoodMessage,
  type CompanionPebbleMessage,
  type CompanionRejectedMessage,
  type CompanionRejectReason,
  type CompanionStateMessage,
} from '@ronnage/protocol';

export const toCompanionState = (value: unknown): CompanionStateMessage | null =>
  parseCompanionState(value);
export const toCompanionBody = (value: unknown): CompanionBodyMessage | null =>
  parseCompanionBody(value);
export const toCompanionPebble = (value: unknown): CompanionPebbleMessage | null =>
  parseCompanionPebble(value);
export const toCompanionFood = (value: unknown): CompanionFoodMessage | null =>
  parseCompanionFood(value);
export const toCompanionBrought = (value: unknown): CompanionBroughtMessage | null =>
  parseCompanionBrought(value);

/** An unknown reason counts as `unavailable`; the text always comes from the table of the protocol. */
export function toCompanionRejected(value: unknown): CompanionRejectedMessage | null {
  if (typeof value !== 'object' || value === null) return null;
  const { do: asked, reason } = value as Record<string, unknown>;
  const order = COMPANION_ORDERS.find((one) => one === asked);
  if (!order) return null;
  const why: CompanionRejectReason =
    typeof reason === 'string' && Object.hasOwn(COMPANION_REJECT_REASONS, reason)
      ? (reason as CompanionRejectReason)
      : 'unavailable';
  return { do: order, reason: why, i18nKey: COMPANION_REJECT_REASONS[why].i18nKey };
}
