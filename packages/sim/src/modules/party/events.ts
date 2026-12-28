import type { EntityId } from '../../core';
import type {
  PartyError,
  PartyInviteEnd,
  PartyInviteView,
  PartyLeaveReason,
  PartyRequestName,
  PartyStepEnd,
} from './types';

declare module '../../core/events' {
  interface SimEvents {
    /** D1: a card for somebody. */
    'party.invited': PartyInviteView;
    /** The card is gone. `accepted` comes before `party.changed`. */
    'party.invite_ended': PartyInviteView & { end: PartyInviteEnd };
    /** Members, their places or who steps with whom changed; everybody named asks `partyOf` again (also who is out of it now). */
    'party.changed': { characterIds: string[] };
    /** Somebody is in. `again` = after a restart of the server, without a card. */
    'party.joined': { characterId: string; others: string[]; again?: true };
    /** Somebody is out; `others` = who is left (one alone is no bond: both are out and `others` has him). */
    'party.left': { characterId: string; name: string; others: string[]; reason: PartyLeaveReason };
    /** Left the game and keeps his place, or came back. */
    'party.presence': { characterId: string; name: string; others: string[]; here: boolean };
    /** `with` = character id of the friend. `end` only without one; `waits` = it ends once the fight is over. */
    'party.step_changed': {
      entity: EntityId;
      with: string | null;
      end?: PartyStepEnd;
      waits?: true;
    };
    /** The ONLY source of `party_rejected` in the simulation: exactly one per refused command, also of `progression.step` and `travel.meet`. */
    'party.rejected': {
      entity: EntityId;
      request: PartyRequestName;
      reason: PartyError;
      /** `cooldown`. */
      seconds?: number;
    };
  }
}
