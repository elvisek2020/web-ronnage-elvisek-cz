/** D2 (docs/milestones/D2.md, ADR 0100): the companion behind the host. Asleep (`balance.companions`) the simulation answers every order with `unavailable`. */
import { activeCompanions } from '@ronnage/shared';
import { COMPANIONS_COMMANDS, prepareCompanions } from '@ronnage/sim';
import { defineServerFeature } from '../../rooms/host/room-host';
import { ZoneCompanions } from './zone-companions';

export const companionsFeature = defineServerFeature({
  id: 'companions',
  // Last of all: nobody asks it, and everybody else keeps his place.
  after: ['inventory', 'hazards', 'lamps'],
  commands: { companion: COMPANIONS_COMMANDS.order },
  room(ctx) {
    const isAwake = activeCompanions(ctx.content) !== undefined;
    // Before the first whistle, or everybody would wait for it.
    prepareCompanions(ctx.content, ctx.zoneId);
    const companions = new ZoneCompanions(ctx, isAwake);
    return {
      subscribe: () => companions.subscribe(),
      joinState: ({ entity }) => companions.sendJoinState(entity),
      release: {
        // Not on a takeover or a reconnection: he goes on with whoever plays the character.
        on: ['drop', 'linger', 'drain'],
        run({ entity }, cause) {
          if (cause === 'drop') companions.away(entity, true);
          else companions.leave(entity);
        },
      },
      left: (_characterId, entity) => companions.left(entity),
      report: (report) => companions.report(report),
      afterStep: () => companions.afterStep(),
    };
  },
});
