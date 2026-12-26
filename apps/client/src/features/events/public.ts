import { serviceToken } from '@ronnage/shared';
import type { EventStore } from '../../events/event-store';

/** The invasion and the XP boost of the zone as the player sees them; the panel of staff shows the same. */
export const EVENTS = serviceToken<EventStore>('events.store');

/** R2.4: the place of the banner of the events, for one that matters more while it is shown (`features/encounters`). */
export interface BannerPlace {
  mount(banner: { readonly element: HTMLElement; readonly shown: boolean }): void;
  /** It came or went. */
  changed(): void;
}
export const EVENT_BANNER_PLACE = serviceToken<BannerPlace>('events.banner_place');
