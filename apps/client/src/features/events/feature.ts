/** Invasions, chains of events (R2.3) and the XP boost (M5.1, docs/modules/client-events.md): banner, reward card and badge (`ui/event-hud.ts`). */
import { defineClientFeature } from '../../host/context';
import { on } from '../../host/messages';
import {
  toEventAftermath,
  toEventProgress,
  toEventReward,
  toEventState,
} from '../../net/event-messages';
import { createEventHud } from '../../ui/event-hud';
import { EVENT_BANNER_PLACE, EVENTS } from './public';

export const eventsFeature = defineClientFeature({
  id: 'events',
  create({ t, items, hud, journal, me, provide }) {
    const events = createEventHud({
      t,
      catalog: items,
      host: hud.element,
      journal,
      level: () => me.level,
    });
    // Below the compass, and in the bar of experience.
    hud.mountEvents(...events.elements);
    hud.progress.mountBoostBadge(events.badge);
    provide(EVENTS, events.store);
    provide(EVENT_BANNER_PLACE, {
      mount(banner) {
        hud.mountEvents(...events.elements, banner.element);
        events.setGuest(banner);
      },
      changed: () => events.guestChanged(),
    });
    return {
      messages: {
        event_state: on(toEventState, (message) => events.state(message)),
        event_progress: on(toEventProgress, (message) => events.progress(message)),
        event_reward: on(toEventReward, (message) => events.reward(message)),
        event_aftermath: on(toEventAftermath, (message) => events.aftermath(message)),
      },
      // The new room sends the running ones again after `self`.
      roomChanged: () => events.reset(),
      // R2.3: the same room does so too, but it does not say everything that ended while the connection was gone.
      selfReady: () => events.store.sameRoomAgain(),
      levelChanged: () => events.levelChanged(),
      dispose: () => events.destroy(),
    };
  },
});
