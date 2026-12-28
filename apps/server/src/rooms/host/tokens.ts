/**
 * M4.20 (ADR 0082 §3): how features and the room reach each other without importing classes. A token names a
 * service; its owner provides it once, the others ask for it. A token without an owner is an error at the start.
 */
import { serviceToken, type TokenMap } from '@ronnage/shared';
import type { EntityId } from '@ronnage/sim';
import type { DiscoveryRepository } from '../../characters/discoveries';
import type { HotbarRepository } from '../../characters/hotbars';
import type { QuestRepository } from '../../characters/quests';
import type { EventRepository } from '../../events/types';
import type { GuestDoor } from '../../guests/types';
import type { InventoryRepository } from '../../inventory/types';
import type { ModerationRepository } from '../../moderation/types';
import type { QuestXpMarks } from '../quest-xp-marks';
import type { ZoneInventory } from '../zone-inventory';
import type { SocialEvents } from '../zone-social';

export { serviceToken, TokenMap, type ServiceToken } from '@ronnage/shared';

// --- provided by the room -----------------------------------------------------------------------------

/** The repositories of the features. A feature names the ones it asks for in `ServerFeature.stores`. */
export type StoreMap = Pick<TokenMap, 'get' | 'find'>;
export const STORES = serviceToken<StoreMap>('room.stores');
export const INVENTORY_STORE = serviceToken<InventoryRepository>('store.inventory');
export const EVENT_STORE = serviceToken<EventRepository>('store.events');
export const DISCOVERY_STORE = serviceToken<DiscoveryRepository>('store.discoveries');
export const QUEST_STORE = serviceToken<QuestRepository>('store.quests');
export const HOTBAR_STORE = serviceToken<HotbarRepository>('store.hotbars');
/** V1: whether an account belongs to the staff now, read from the database; without it nobody does. */
export const MODERATION_STORE =
  serviceToken<Pick<ModerationRepository, 'staffStatusOf'>>('store.moderation');

/** G1 (ADR 0098): who plays as a guest (the budget of free ledger rows, `currencyFlow`); without it nobody does. */
export const GUEST_DOOR = serviceToken<Pick<GuestDoor, 'isGuest'>>('store.guests');

/** Config EVENTS_POLL_INTERVAL_S and EVENTS_SCHEDULE_ENABLED. */
export const EVENTS_SETTINGS = serviceToken<{
  readonly pollIntervalS: number;
  readonly scheduleEnabled: boolean;
}>('room.events_settings');

/** P1: config WORLD_CLOCK_OFFSET_S in milliseconds, 0 but in tests. */
export const WORLD_CLOCK_SETTINGS = serviceToken<{ readonly offsetMs: number }>(
  'room.world_clock_settings',
);

/** D1: config RECONNECT_WINDOW_S in milliseconds: how long a lost connection may come back. */
export const CONNECTION_SETTINGS = serviceToken<{ readonly reconnectWindowMs: number }>(
  'room.connection_settings',
);

/** Level and XP travel with their marks (ADR 0051): the marks and every save of a character stay in the room. */
export interface ProgressSaves {
  /** Completions whose XP is inside the level of this entity. */
  readonly xpMarksOf: (entity: EntityId) => QuestXpMarks | undefined;
  /** Queues a save of the entity with trigger `quest`; no-op for one that already left. */
  readonly saveProgress: (entity: EntityId) => void;
}
export const PROGRESS_SAVES = serviceToken<ProgressSaves>('room.progress_saves');

// --- provided by features -------------------------------------------------------------------------------

/** The transactions of a character, one after another, and the grants of `/gm give`. */
export type InventoryService = Pick<
  ZoneInventory,
  'runExclusive' | 'isBusy' | 'idle' | 'drain' | 'isGrantable' | 'grant'
>;
export const INVENTORY = serviceToken<InventoryService>('inventory');

/** Starts and stops invasions and the XP boost (chat and the admin menu). */
export const EVENTS_RUNNER = serviceToken<SocialEvents>('events.runner');
