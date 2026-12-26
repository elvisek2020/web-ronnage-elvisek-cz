/**
 * `events` (M5.1, ADR 0033, docs/modules/events.md): town invasions (waves of event mobs marching
 * to the town square, contribution = damage to them + healing of fighting players, rewards to every
 * eligible contributor through the InventoryService with ledger reason `event_reward`) and the
 * chains of events (R2.3: steps, aftermaths, the handshake with the database, docs/modules/events.md) and the
 * effective XP boost (the server decides schedule vs manual and sends `events.set_xp_boost`; the
 * factor goes to `progression.setXpFactor`). Deterministic: own seeded streams (`eventStreamSeed`:
 * host-keyed on the server, `eventSeed` of the sim seed in tests and the sim-runner), time
 * only from the injected Clock. Reads the OPTIONAL content part `events` directly (not declared in
 * `contentSchemas`, because a bundle without it is valid: then no invasion exists).
 */
import { MobSchema, ZoneSchema } from '@ronnage/content-schema';
import { z } from 'zod';
import type { GameModule } from '../../core';
import './events';
import {
  chainHoldCommand,
  chainRestoreCommand,
  chainSavedCommand,
  setXpBoostCommand,
  startCommand,
  stopCommand,
} from './commands';
import { EventMob } from './components';
import { subscribeEvents } from './subscriptions';
import { runSystem } from './systems';

export { EventMob } from './components';
export { scaledCount } from './chain';
export {
  eventObjectFor,
  isEventObject,
  isEventPointOpen,
  useEventObject,
  type EventObjectAnswer,
} from './chain-run';
export { hastenChain } from './chains';
export type { RunSlot as EventSlot } from './state';
export {
  chainRunOf,
  chainStateOf,
  contributionOf,
  contributionsOf,
  eventRunOf,
  isEventMob,
  pendingEventRewards,
  xpBoostOf,
} from './api';
export {
  CHAIN_SAVE_WAIT_MS,
  CHAIN_SCAN_MS,
  EVENTS_COMMANDS,
  EVENTS_ERRORS,
  EVENT_OUTCOMES as SIM_EVENT_OUTCOMES,
  EVENT_PHASES as SIM_EVENT_PHASES,
  XP_BOOST_SOURCES as SIM_XP_BOOST_SOURCES,
  REWARD_MAX_ATTEMPTS,
  REWARD_CONFLICT_WAIT_MS,
  REWARD_RETRY_WAIT_MS,
  REWARD_SALT,
  SPAWN_SALT,
  EVENT_REWARD_SEED_STREAM,
  EVENT_SPAWN_SEED_STREAM,
  EVENT_STOP_REASONS,
  eventSeed,
  eventStreamSeed,
  type ChainHoldPayload,
  type ChainRestorePayload,
  type ChainRunView,
  type ChainSavedPayload,
  type ChainState,
  type ChainStepCause,
  type ContributionView,
  type EventMobInfo,
  type EventOutcome as SimEventOutcome,
  type EventPhase as SimEventPhase,
  type EventRewardPlan,
  type EventRunView,
  type EventsError,
  type EventSetXpBoostPayload,
  type EventStartPayload,
  type EventStopPayload,
  type EventStopReason,
  type XpBoostSource as SimXpBoostSource,
  type XpBoostView,
} from './types';

export const eventsModule: GameModule = {
  id: 'events',
  dependsOn: [
    'spatial',
    'movement',
    'presence',
    'vitals',
    'combat',
    'spawn',
    'ai',
    'progression',
    'inventory',
  ],
  contentSchemas: {
    mobs: z.record(z.string(), MobSchema),
    zones: z.record(z.string(), ZoneSchema),
  },
  components: [EventMob],
  commands: [
    startCommand,
    stopCommand,
    setXpBoostCommand,
    chainSavedCommand,
    chainRestoreCommand,
    chainHoldCommand,
  ],
  systems: [runSystem],
  subscribe: subscribeEvents,
};
