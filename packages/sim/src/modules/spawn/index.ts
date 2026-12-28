/**
 * `spawn`: mobs of a zone - initial population, death bookkeeping (`spawn.mob_killed`), corpse
 * removal and respawn timers (docs/modules/spawn.md). Mobs are never persisted.
 */
import { BalanceSchema, MobSchema, ZoneSchema } from '@ronnage/content-schema';
import { z } from 'zod';
import type { GameModule } from '../../core';
import './events';
import { populateCommand } from './commands';
import { Mob } from './components';
import { subscribeSpawn } from './subscriptions';
import { respawnSystem } from './systems';

export { Mob } from './components';
export {
  callRare,
  holdRespawns,
  isSameBand,
  isStrongMob,
  mobCount,
  mobLevelOf,
  mobTemplateOf,
  removeMob,
  slotsOfBand,
  spawnIndexOf,
  spawnMobAt,
  type SpawnMobAtOptions,
} from './api';
export { livingMobOf } from './slots';
export { isRareComing, LOOSE_SLOT } from './state';
export { SPAWN_COMMANDS, SPAWN_ERRORS, type PopulatePayload, type SpawnError } from './types';

export const spawnModule: GameModule = {
  id: 'spawn',
  dependsOn: ['spatial', 'movement', 'vitals'],
  contentSchemas: {
    mobs: z.record(z.string(), MobSchema),
    zones: z.record(z.string(), ZoneSchema),
    balance: z.looseObject({ spawn: BalanceSchema.shape.spawn }),
  },
  components: [Mob],
  commands: [populateCommand],
  systems: [respawnSystem],
  subscribe: subscribeSpawn,
};
