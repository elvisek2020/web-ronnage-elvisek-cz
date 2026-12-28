/** D1 (ADR 0099): shape checks of the bond (packages/protocol/src/party.ts). Null = ignore the message. */
import {
  parsePartyCalled,
  parsePartyInvited,
  parsePartyList,
  parsePartyLoot,
  parsePartyState,
  PARTY_REJECT_REASONS,
  PARTY_REQUESTS,
  type PartyCalledMessage,
  type PartyInvitedMessage,
  type PartyListMessage,
  type PartyLootMessage,
  type PartyRejectedMessage,
  type PartyRejectReason,
  type PartyStateMessage,
} from '@ronnage/protocol';

export const toPartyState = (value: unknown): PartyStateMessage | null => parsePartyState(value);
export const toPartyInvited = (value: unknown): PartyInvitedMessage | null =>
  parsePartyInvited(value);
export const toPartyList = (value: unknown): PartyListMessage | null => parsePartyList(value);
export const toPartyCalled = (value: unknown): PartyCalledMessage | null => parsePartyCalled(value);
export const toPartyLoot = (value: unknown): PartyLootMessage | null => parsePartyLoot(value);

/** An unknown reason, or one whose number is missing, counts as `unavailable`; the text always comes from the table of the protocol. */
export function toPartyRejected(value: unknown): PartyRejectedMessage | null {
  if (typeof value !== 'object' || value === null) return null;
  const { params, reason, request } = value as Record<string, unknown>;
  const asked = PARTY_REQUESTS.find((one) => one === request);
  if (!asked) return null;
  const known: PartyRejectReason =
    typeof reason === 'string' && Object.hasOwn(PARTY_REJECT_REASONS, reason)
      ? (reason as PartyRejectReason)
      : 'unavailable';
  const { seconds } = (typeof params === 'object' && params !== null ? params : {}) as {
    seconds?: unknown;
  };
  const counted = Number.isSafeInteger(seconds) && (seconds as number) >= 0;
  const needsNumber = known === 'too_many' || known === 'cooldown';
  const why = needsNumber && !counted ? 'unavailable' : known;
  return {
    request: asked,
    reason: why,
    i18nKey: PARTY_REJECT_REASONS[why].i18nKey,
    ...(why === known && counted && { params: { seconds: seconds as number } }),
  };
}
