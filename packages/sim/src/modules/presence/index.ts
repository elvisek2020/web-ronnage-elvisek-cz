/**
 * `presence`: player characters entering and leaving the zone (docs/modules/presence.md).
 * Public surface for other modules and the server adapter; internals stay private.
 */
import { ClassSchema, ZoneSchema } from '@ronnage/content-schema';
import { z } from 'zod';
import type { GameModule } from '../../core';
import './events';
import { despawnCommand, spawnCommand } from './commands';
import { Player } from './components';

export { Player } from './components';
export { findPlayerEntity, isBot } from './queries';
export {
  PRESENCE_COMMANDS,
  PRESENCE_ERRORS,
  type DespawnPayload,
  type DespawnReason,
  type SpawnInventory,
  type SpawnPayload,
} from './types';

export const presenceModule: GameModule = {
  id: 'presence',
  dependsOn: ['spatial'],
  contentSchemas: {
    zones: z.record(z.string(), ZoneSchema),
    classes: z.record(z.string(), ClassSchema),
  },
  components: [Player],
  commands: [spawnCommand, despawnCommand],
};
