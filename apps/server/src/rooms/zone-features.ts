/**
 * M4.20 (ADR 0082, docs/modules/host.md): what the zone room gives its features before it exists: their order, the
 * stores, the loads of a join and the check at the start of the process.
 */
import type { ContentBundle } from '@ronnage/content-schema';
import type { ClientMessageType } from '@ronnage/protocol';
import { resolveFeatures } from '@ronnage/shared';
import type { GameModule } from '@ronnage/sim';
import type { DiscoveryRepository } from '../characters/discoveries';
import type { HotbarRepository } from '../characters/hotbars';
import type { QuestRepository } from '../characters/quests';
import type { CharacterRecord } from '../characters/types';
import type { EventRepository } from '../events/types';
import { SERVER_FEATURES } from '../features';
import type { InventoryRepository } from '../inventory/types';
import type { Logger } from '../logger';
import type { ServerMetrics } from '../metrics';
import type { ModerationRepository } from '../moderation/types';
import { createMemoryDiscoveryRepository } from '../persistence/memory-discoveries';
import { createMemoryHotbarRepository } from '../persistence/memory-hotbars';
import { createMemoryQuestRepository } from '../persistence/memory-quests';
import { type JoinLoads, loadJoin } from './host/join-loads';
import { rehearse, requireStores } from './host/rehearsal';
import {
  CONNECTION_SETTINGS,
  DISCOVERY_STORE,
  EVENT_STORE,
  EVENTS_SETTINGS,
  HOTBAR_STORE,
  INVENTORY_STORE,
  GUEST_DOOR,
  MODERATION_STORE,
  PROGRESS_SAVES,
  type ProgressSaves,
  QUEST_STORE,
  type StoreMap,
  STORES,
  TokenMap,
  WORLD_CLOCK_SETTINGS,
} from './host/tokens';

/** The part of `ZoneRoomDeps` the features live on. */
export interface ZoneFeatureDeps {
  readonly zoneId: string;
  readonly content: ContentBundle;
  readonly modules: readonly GameModule[];
  readonly tickRateHz: number;
  readonly logger: Logger;
  readonly metrics: ServerMetrics;
  /**
   * Stores of the features by token, one line each in index.ts. `events`, `discoveries`, `quests` and `hotbars` below
   * are the same stores by name, as the fixtures hand them in; the same one twice is an error.
   */
  readonly stores?: TokenMap;
  /**
   * NODE_ENV=production: a store that is missing ends the start. Otherwise `defineZoneRoom` keeps action bars,
   * discoveries and quests in memory (one per room definition) and event runs are not recorded.
   */
  readonly requireStores?: boolean;
  /**
   * M5 (ADR 0027, docs/milestones/M5.md §6.1): the InventoryService. The room loads each joining
   * character's inventory (starter kit included) and applies every mutation the sim requests
   * (`inventory.mutation_requested` → `apply` → `inventory.commit`). Required: items must never
   * move outside a DB transaction.
   */
  readonly inventory: InventoryRepository;
  /** M5.1 (ADR 0033, docs/milestones/M5.1.md §6): event run history, manual XP boosts and the CLI request queue. */
  readonly events?: EventRepository;
  /** M5.1: config EVENTS_POLL_INTERVAL_S (schedule + CLI requests; 0 = off). Default 5. */
  readonly eventsPollIntervalS?: number;
  /** M5.1: config EVENTS_SCHEDULE_ENABLED (automatic invasions and boost windows). Default true. */
  readonly eventsScheduleEnabled?: boolean;
  /** P1: config WORLD_CLOCK_OFFSET_S (sea, day and walkers together; tests only). Default 0. */
  readonly worldClockOffsetS?: number;
  /** D1: config RECONNECT_WINDOW_S, the one the room waits. Default 0. */
  readonly reconnectWindowS?: number;
  /** M6.2 (ADR 0040): stored discoveries (table `character_discovery`), written on every `discovery.found`. */
  readonly discoveries?: DiscoveryRepository;
  /** M6.1 (ADR 0051): stored quest logs (tables `character_quest`, `character_quest_done`). */
  readonly quests?: QuestRepository;
  /** M7 (ADR 0032): stored action bars (table `character_hotbar`). */
  readonly hotbars?: HotbarRepository;
  /** V1: the store the room asks for sanctions, for features that let only the staff do something. */
  readonly moderation?: Pick<ModerationRepository, 'staffStatusOf'> &
    Partial<Pick<ModerationRepository, 'guests'>>;
}

const DEFAULT_EVENTS_POLL_INTERVAL_S = 5;

/** In calling order. A wrong `after` ends the process here, before anybody can join. */
export const FEATURES = resolveFeatures(SERVER_FEATURES);

/** The repositories as the features ask for them. */
export function storesOf(deps: ZoneFeatureDeps): TokenMap {
  const stores = new TokenMap(deps.stores).set(INVENTORY_STORE, deps.inventory);
  if (deps.events) stores.set(EVENT_STORE, deps.events);
  if (deps.discoveries) stores.set(DISCOVERY_STORE, deps.discoveries);
  if (deps.quests) stores.set(QUEST_STORE, deps.quests);
  if (deps.hotbars) stores.set(HOTBAR_STORE, deps.hotbars);
  if (deps.moderation) stores.set(MODERATION_STORE, deps.moderation);
  if (deps.moderation?.guests) stores.set(GUEST_DOOR, deps.moderation.guests); // G1
  return stores;
}

/** What the room itself provides to the features. */
export function servicesOf(
  deps: Pick<
    ZoneFeatureDeps,
    'eventsPollIntervalS' | 'eventsScheduleEnabled' | 'worldClockOffsetS' | 'reconnectWindowS'
  >,
  stores: StoreMap,
  progress: ProgressSaves,
): TokenMap {
  return new TokenMap()
    .set(STORES, stores)
    .set(EVENTS_SETTINGS, {
      pollIntervalS: deps.eventsPollIntervalS ?? DEFAULT_EVENTS_POLL_INTERVAL_S,
      scheduleEnabled: deps.eventsScheduleEnabled ?? true,
    })
    .set(WORLD_CLOCK_SETTINGS, { offsetMs: (deps.worldClockOffsetS ?? 0) * 1000 })
    .set(CONNECTION_SETTINGS, { reconnectWindowMs: (deps.reconnectWindowS ?? 0) * 1000 })
    .set(PROGRESS_SAVES, progress);
}

/** During `onAuth`, after everything that may refuse the join. `room` = the one that runs, if there is one. */
export function loadFeatures(
  deps: ZoneFeatureDeps,
  character: CharacterRecord,
  room?: { featureIdle(featureId: string, characterId: string): Promise<void> } | null,
): Promise<JoinLoads> {
  const { content, metrics, logger: log, zoneId } = deps;
  return loadJoin(
    FEATURES,
    { content, metrics, log, stores: storesOf(deps) },
    { character, zoneId },
    room ? (featureId) => room.featureIdle(featureId, character.id) : undefined,
  );
}

/**
 * The dependencies a room can run with, or an error that ends the start of the process: a store is missing
 * (`requireStores`), a feature fails, a client message has no owner or two.
 */
export function checkedStart<T extends ZoneFeatureDeps>(
  input: T,
  roomMessages: readonly ClientMessageType[],
): T {
  const given = storesOf(input);
  if (input.requireStores) requireStores(FEATURES, given);
  // One per room definition: onAuth and the room share it.
  const deps = {
    ...input,
    ...(given.find(HOTBAR_STORE) ? {} : { hotbars: createMemoryHotbarRepository() }),
    ...(given.find(DISCOVERY_STORE) ? {} : { discoveries: createMemoryDiscoveryRepository() }),
    ...(given.find(QUEST_STORE) ? {} : { quests: createMemoryQuestRepository() }),
  };
  const progress: ProgressSaves = { xpMarksOf: () => undefined, saveProgress: () => {} };
  rehearse(
    FEATURES,
    deps,
    storesOf(deps),
    (stores) => servicesOf(deps, stores, progress),
    roomMessages,
  );
  return deps;
}
