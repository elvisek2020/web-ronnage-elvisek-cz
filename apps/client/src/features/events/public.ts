import { serviceToken } from '@ronnage/shared';
import type { EventStore } from '../../events/event-store';

/** The invasion and the XP boost of the zone as the player sees them; the panel of staff shows the same. */
export const EVENTS = serviceToken<EventStore>('events.store');
