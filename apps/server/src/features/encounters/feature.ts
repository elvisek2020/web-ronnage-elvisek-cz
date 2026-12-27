/** Fights that belong to one character (R2.4, ADR 0090): `ZoneEncounters` behind the host. */
import { defineServerFeature } from '../../rooms/host/room-host';
import { MODERATION_STORE, STORES } from '../../rooms/host/tokens';
import { ZoneEncounters } from './zone-encounters';

export const encountersFeature = defineServerFeature({
  id: 'encounters',
  // Whoever comes back hears of the marks and the quests first.
  after: ['quests', 'fights'],
  // V1: who may wake a fight that sleeps.
  stores: [MODERATION_STORE],
  room(ctx) {
    const encounters = new ZoneEncounters(ctx, ctx.use(STORES).find(MODERATION_STORE));
    return {
      messages: { encounter_start: (actor, { id }) => void encounters.ask(actor, id) },
      subscribe: () => encounters.subscribe(),
      joinState: ({ entity }) => encounters.sendJoinState(entity),
      release: {
        // Not on a takeover: the other connection goes on with the same fight.
        on: ['drop', 'linger', 'drain'],
        run({ entity }, cause) {
          encounters.forget(entity);
          if (cause === 'drop') encounters.away(entity, true);
          else encounters.cancel(entity);
        },
      },
      left: (_characterId, entity) => encounters.left(entity),
      report: (report) => encounters.report(report),
      afterStep: () => encounters.afterStep(),
    };
  },
});
