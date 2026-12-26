import { defineComponent } from '../../core';
import type { EventMobInfo } from './types';

/**
 * A mob of an event (M5.1). Added by `events` right after `spawn.spawnMobAt`; owned by `events`,
 * others read it only through `isEventMob`.
 */
export type EventMob = EventMobInfo;
export const EventMob = defineComponent<EventMob>('events.mob');
