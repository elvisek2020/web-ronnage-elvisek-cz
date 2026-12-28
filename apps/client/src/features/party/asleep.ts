/** D1: readers of the messages while the content keeps the bond asleep: the server sends none of them but a refusal nobody asked for. */
import { on } from '../../host/messages';
import {
  toPartyCalled,
  toPartyInvited,
  toPartyList,
  toPartyLoot,
  toPartyRejected,
  toPartyState,
} from '../../net/party-messages';

const nothing = () => undefined;
export const clientMessagesOff = {
  party_state: on(toPartyState, nothing),
  party_invited: on(toPartyInvited, nothing),
  party_list: on(toPartyList, nothing),
  party_called: on(toPartyCalled, nothing),
  party_loot: on(toPartyLoot, nothing),
  party_rejected: on(toPartyRejected, nothing),
};
