/**
 * `discovery` (M6.2, ADR 0040, docs/modules/discovery.md): what each player character has found
 * in the world: waystones (walk within `balance.world.waystone_discover_radius_m`) and landmark
 * areas (`discover` with XP, `vista`). Restored from the DB by a trusted room command, never
 * forgotten; the server persists every `discovery.found`. `travel` reads it through the public
 * queries.
 */
import { BalanceSchema, ZoneSchema } from '@ronnage/content-schema';
import { z } from 'zod';
import type { GameModule } from '../../core';
import './events';
import { restoreCommand } from './commands';
import { Discoveries, DiscoveryEntered, DiscoveryUnknown, Finds } from './components';
import { subscribeDiscovery } from './subscriptions';
import { scanSystem } from './systems';

export { Discoveries } from './components';
export { addFind, discoveriesOf, findsOf, hasDiscoveredWaystone, learnWaystone } from './api';
export { areFindsKnown, findPlaceOfDay, openFindOf, type OpenFind } from './finds';
export {
  DISCOVERY_COMMANDS,
  DISCOVERY_ERRORS,
  SIM_DISCOVERY_KINDS,
  type DiscoveryError,
  type DiscoveryRestorePayload,
  type DiscoveryState,
  type SimDiscoveryKind,
  type StoredFind,
} from './types';

export const discoveryModule: GameModule = {
  id: 'discovery',
  dependsOn: ['spatial', 'presence', 'vitals', 'progression'],
  contentSchemas: {
    zones: z.record(z.string(), ZoneSchema),
    // `world` is optional: without it the scan does nothing.
    balance: z.looseObject({ world: BalanceSchema.shape.world }),
  },
  components: [Discoveries, DiscoveryEntered, DiscoveryUnknown, Finds],
  commands: [restoreCommand],
  systems: [scanSystem],
  subscribe: subscribeDiscovery,
};
