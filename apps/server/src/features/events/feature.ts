/** Invasions and the XP boost (M5.1, ADR 0033): `ZoneEvents` behind the host. */
import { defineServerFeature } from '../../rooms/host/room-host';
import { EVENT_STORE, EVENTS_RUNNER, EVENTS_SETTINGS, STORES } from '../../rooms/host/tokens';
import { ZoneEvents } from '../../rooms/zone-events';

export const eventsFeature = defineServerFeature({
  id: 'events',
  after: ['inventory'],
  stores: [EVENT_STORE],
  room(ctx) {
    const { zoneId, content, sim, state, metrics, log, now } = ctx;
    const { pollIntervalS, scheduleEnabled } = ctx.use(EVENTS_SETTINGS);
    // Without a store the runs are not recorded and the CLI cannot reach the room (fixtures).
    const repository = ctx.use(STORES).find(EVENT_STORE);
    const events = new ZoneEvents(
      {
        zoneId,
        content,
        sim,
        state,
        metrics,
        log,
        repository,
        pollIntervalS,
        scheduleEnabled,
        now,
      },
      {
        broadcast: ctx.broadcast,
        sendToEntity: ctx.sendToEntity,
        liveBindings: ctx.played,
        enqueue: (command) => sim.enqueue(command),
        setInterval: ctx.setInterval,
        isClosed: ctx.isClosed,
      },
    );
    ctx.provide(EVENTS_RUNNER, events);
    return {
      subscribe() {
        events.subscribe();
        // Closes runs of a previous process, restores a manual boost, starts the poll.
        void events.start();
      },
      joinState: ({ client, characterId }, cause) =>
        events.sendJoinState(client, characterId, cause === 'reconnect'),
      report: (report) => events.handleTickReport(report),
      afterStep: () => events.afterStep(),
      // A running invasion ends `aborted` (no rewards) in the next step, before the despawns.
      closing: (reason) => events.drain(reason),
      settle: () => events.settled(),
      dispose: () => events.dispose(),
    };
  },
});
