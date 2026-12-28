/** D1 (docs/milestones/D1.md, ADR 0099, docs/modules/party.md): names, payloads and answers of the module `party`. */
import type { EntityId } from '../../core';

export const PARTY_MODULE_ID = 'party';

/** Commands of the module; `progression.step` and `travel.meet` belong to the modules that own levels and ways. The actor is the asking character. */
export const PARTY_COMMANDS = {
  /** The server resolved the name and looked at blocks, mutes, guests and limits. */
  invite: 'party.invite',
  /** = protocol `party_answer`. */
  answer: 'party.answer',
  /** = protocol `party_leave`. */
  leave: 'party.leave',
  /** = protocol `party_remove`. */
  remove: 'party.remove',
  /** Trusted (actor null): these two named each other after a restart (`party_again`, matched by the server). */
  again: 'party.again',
} as const;

export interface PartyInvitePayload {
  characterId: string;
}
export interface PartyAnswerPayload {
  id: number;
  yes: boolean;
}
export interface PartyRemovePayload {
  member: number;
}
export interface PartyAgainPayload {
  characterIds: readonly [string, string];
}

/** What a client asked for (= `PARTY_REQUESTS` of the protocol, a server test compares them). */
export type PartyRequestName =
  'invite' | 'answer' | 'leave' | 'remove' | 'step' | 'meet' | 'call' | 'people' | 'again';

/** Refusals the simulation knows (part of `PARTY_REJECT_REASONS` of the protocol; the others are the server's own). */
export const PARTY_ERRORS = {
  invalid: 'invalid',
  unavailable: 'unavailable',
  self: 'self',
  bot: 'bot',
  together: 'together',
  taken: 'taken',
  full: 'full',
  asked: 'asked',
  expired: 'expired',
  no_member: 'no_member',
  not_yours: 'not_yours',
  dead: 'dead',
  in_combat: 'in_combat',
  away: 'away',
  too_far: 'too_far',
  not_weaker: 'not_weaker',
  private_fight: 'private_fight',
  super_mode: 'super_mode',
  sitting: 'sitting',
  busy: 'busy',
  cooldown: 'cooldown',
  near: 'near',
  no_closer: 'no_closer',
} as const;
export type PartyError = (typeof PARTY_ERRORS)[keyof typeof PARTY_ERRORS];

/** `declined` = „Teď ne“; `gone` = one of the two left the game or found another bond. */
export type PartyInviteEnd = 'accepted' | 'declined' | 'expired' | 'gone';
/** Why somebody is out. `gone` = away for longer than `away_s`. */
export type PartyLeaveReason = 'left' | 'removed' | 'gone';
/** Why a body has its own strength again: asked for it, the friend is out of the bond, too far or away too long, no longer weaker; or he left himself. */
export type PartyStepEnd = 'asked' | 'parted' | 'far' | 'away' | 'level' | 'private_fight' | 'left';

/** A character of a bond, also one who is away. */
export interface PartyMemberView {
  /** Number for the wire, never used again. */
  member: number;
  /** 0 …, stays while others come and go. */
  seat: number;
  characterId: string;
  /** As the simulation saw them last. */
  name: string;
  classId: string;
  /** Null while he is away. */
  entity: EntityId | null;
  /** Until his place is free (`clock.nowMs`); null while he is here. */
  awayUntilMs: number | null;
  /** Who brought him: only that one may take him out. Null = he began it, or it is together again after a restart. */
  invitedBy: string | null;
}

export interface PartyInviteView {
  id: number;
  fromCharacterId: string;
  toCharacterId: string;
  expiresAtMs: number;
}
