/** V3 (ADR 0097): shape checks of the buckles (packages/protocol/src/buckles.ts). Null = ignore the message. */
import {
  BUCKLE_REJECT_REASONS,
  type BuckleRejectedMessage,
  type BuckleRejectReason,
  type BucklesMessage,
  EQUIP_SLOTS,
  parseBuckles,
} from '@ronnage/protocol';

export const toBuckles = (value: unknown): BucklesMessage | null => parseBuckles(value);

const isCount = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0;

/** An unknown reason counts as `failed`, so whoever waits for an answer has one; the text always comes from the table of the protocol. */
export function toBuckleRejected(value: unknown): BuckleRejectedMessage | null {
  if (typeof value !== 'object' || value === null) return null;
  const { slot, reason, params } = value as Record<string, unknown>;
  const why: BuckleRejectReason =
    typeof reason === 'string' && Object.hasOwn(BUCKLE_REJECT_REASONS, reason)
      ? (reason as BuckleRejectReason)
      : 'failed';
  const { level, missing } = (
    typeof params === 'object' && params !== null ? params : {}
  ) as Record<string, unknown>;
  // Their words name a number: without one the text would show its placeholder.
  const needsLevel = why === 'level_too_low' && !isCount(level);
  const needsMissing = why.startsWith('not_enough_') && !isCount(missing);
  if (needsLevel || needsMissing) return toBuckleRejected({ slot, reason: 'failed' });
  const numbers = { ...(isCount(level) && { level }), ...(isCount(missing) && { missing }) };
  return {
    slot: EQUIP_SLOTS.find((one) => one === slot) ?? null,
    reason: why,
    i18nKey: BUCKLE_REJECT_REASONS[why].i18nKey,
    ...(Object.keys(numbers).length > 0 && { params: numbers }),
  };
}
