/** Discoveries and waystone travel (M6.2, ADR 0040): `ZoneWorld` behind the host. */
import type { DiscoveryRow } from '../../characters/discoveries';
import { defineServerFeature } from '../../rooms/host/room-host';
import { DISCOVERY_STORE, STORES } from '../../rooms/host/tokens';
import { loadJoinDiscoveries, ZoneWorld } from '../../rooms/zone-world';

export const worldFeature = defineServerFeature<readonly DiscoveryRow[]>({
  id: 'world',
  after: ['events'],
  stores: [DISCOVERY_STORE],
  load: ({ stores, log }, { character, zoneId }) =>
    loadJoinDiscoveries(stores.find(DISCOVERY_STORE), character, zoneId, log),
  room(ctx) {
    const { zoneId, content, sim, metrics, log } = ctx;
    const repository = ctx.use(STORES).get(DISCOVERY_STORE);
    const world = new ZoneWorld({ zoneId, content, sim, repository, metrics, log }, ctx);
    return {
      // Its `seq` stays in the adapter and comes back in `travel_rejected`.
      messages: {
        waystone_travel: (actor, data) => world.handleTravel(actor, data),
        portal_use: (actor, data) => world.handlePortal(actor, data), // R2.4
      },
      subscribe: () => world.subscribe(),
      stageJoin: (characterId, rows) => world.stageJoin(characterId, rows),
      spawned: (characterId, entity) => world.restoreOnSpawn(characterId, entity),
      joinState: ({ client, entity }, cause) =>
        world.sendJoinState(client, entity, cause === 'spawn'),
      release: {
        // Not on a drop or a reconnection: a journey survives a short gap of the network.
        on: ['takeover', 'linger', 'drain'],
        run: ({ entity }) => world.cancelTravel(entity),
      },
      report: (report) => world.handleTickReport(report),
      afterStep: () => world.afterStep(),
      autosave: () => world.autosave(),
      settle: () => world.settled(),
      dispose: () => world.dispose(),
    };
  },
});
