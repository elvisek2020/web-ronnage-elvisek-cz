/** Invasions and the XP boost (M5.1, docs/modules/client-events.md): banner, reward card and badge (`ui/event-hud.ts`). */
import { defineClientFeature } from '../../host/context';
import { on } from '../../host/messages';
import { toEventProgress, toEventReward, toEventState } from '../../net/event-messages';
import { createEventHud } from '../../ui/event-hud';
import { EVENTS } from './public';

export const eventsFeature = defineClientFeature({
  id: 'events',
  create({ t, items, hud, journal, provide }) {
    const events = createEventHud({ t, catalog: items, host: hud.element, journal });
    // Below the compass, and in the bar of experience.
    hud.mountEvents(...events.elements);
    hud.progress.mountBoostBadge(events.badge);
    provide(EVENTS, events.store);
    return {
      messages: {
        event_state: on(toEventState, (message) => events.state(message)),
        event_progress: on(toEventProgress, (message) => events.progress(message)),
        event_reward: on(toEventReward, (message) => events.reward(message)),
      },
      // The new room sends the running ones again after `self`.
      roomChanged: () => events.reset(),
      dispose: () => events.destroy(),
    };
  },
});
