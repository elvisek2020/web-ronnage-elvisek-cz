/** R3: shape checks of the answers (packages/protocol/src/branches.ts). Null = ignore the message. */
import {
  BRANCH_ACTIONS,
  BRANCH_REJECT_REASONS,
  type BranchRejectedMessage,
  type BranchRejectReason,
  type BranchStateMessage,
  parseBranchState,
} from '@ronnage/protocol';

export const toBranchState = (value: unknown): BranchStateMessage | null => parseBranchState(value);

/** An unknown reason counts as `invalid`; the text always comes from the table of the protocol. */
export function toBranchRejected(value: unknown): BranchRejectedMessage | null {
  if (typeof value !== 'object' || value === null) return null;
  const { action, reason } = value as Record<string, unknown>;
  const known = BRANCH_ACTIONS.find((one) => one === action);
  if (known === undefined) return null;
  const why: BranchRejectReason =
    typeof reason === 'string' && Object.hasOwn(BRANCH_REJECT_REASONS, reason)
      ? (reason as BranchRejectReason)
      : 'invalid';
  return { action: known, reason: why, i18nKey: BRANCH_REJECT_REASONS[why].i18nKey };
}
