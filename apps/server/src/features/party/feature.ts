/**
 * D1 (docs/milestones/D1.md, ADR 0099): „Družina“, `ZoneParty` behind the host. While it sleeps (`activeParty`) every request is answered with `unavailable` and the
 * simulation never hears of one. Every request goes through here, also the ones that are one command: a bot is refused first.
 */
import {
  type ClientMessageType,
  PARTY_REJECT_REASONS,
  PARTY_REQUESTS,
  type PartyRequest,
} from '@ronnage/protocol';
import { activeParty } from '@ronnage/shared';
import type { EntityId } from '@ronnage/sim';
import { defineServerFeature, type RoomFeature } from '../../rooms/host/room-host';
import { CONNECTION_SETTINGS, GUEST_DOOR, STORES } from '../../rooms/host/tokens';
import { ZoneParty } from './zone-party';

export const partyFeature = defineServerFeature({
  id: 'party',
  // Last of all: nobody asks it, and everybody else keeps his place.
  after: ['inventory', 'hazards', 'lamps'],
  stores: [GUEST_DOOR],
  room(ctx) {
    const rules = activeParty(ctx.content.balance);
    if (!rules) return { messages: asleep(ctx.sendToEntity) };
    const guests = ctx.use(STORES).find(GUEST_DOOR);
    const party = new ZoneParty(
      ctx,
      rules,
      (accountId) => guests?.isGuest(accountId) ?? false,
      ctx.use(CONNECTION_SETTINGS).reconnectWindowMs,
    );
    return {
      messages: {
        party_invite: (actor, message) => party.invite(actor, message),
        party_answer: (actor, message) => party.forward('answer', actor, message),
        party_leave: (actor, message) => party.forward('leave', actor, message),
        party_remove: (actor, message) => party.forward('remove', actor, message),
        party_step: (actor, message) => party.forward('step', actor, message),
        party_meet: (actor, message) => party.forward('meet', actor, message),
        party_call: (actor, message) => party.call(actor, message),
        party_people: (actor) => party.people(actor),
        party_again: (actor, message) => party.again(actor, message),
      },
      subscribe: () => party.subscribe(),
      joinState: (member, cause) => party.sendJoinState(member, cause),
      release: {
        on: ['drop', 'takeover', 'reconnect', 'linger', 'drain'],
        run: (member, cause) => party.release(member, cause),
      },
      left: (characterId, entity) => party.left(characterId, entity),
      report: () => party.report(),
      afterStep: () => party.afterStep(),
      dispose: () => party.dispose(),
    };
  },
});

function asleep(
  sendToEntity: Parameters<Parameters<typeof defineServerFeature>[0]['room']>[0]['sendToEntity'],
): RoomFeature<never>['messages'] {
  const refuse = (request: PartyRequest) => (entity: EntityId) => {
    const { i18nKey } = PARTY_REJECT_REASONS.unavailable;
    sendToEntity(entity, 'party_rejected', { request, reason: 'unavailable', i18nKey });
  };
  return Object.fromEntries(
    PARTY_REQUESTS.map((request) => [
      `party_${request}` satisfies ClientMessageType,
      refuse(request),
    ]),
  );
}
