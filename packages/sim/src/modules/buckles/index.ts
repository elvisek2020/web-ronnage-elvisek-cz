/**
 * `buckles` (V3, ADR 0097, docs/modules/buckles.md): Radim tempers a buckle for each of the seven places. This module only sells the steps. They
 * lie in `Inventory.buckles`, below it, because `vitals` and `inventory` count them into the gear and they are stored under the same revision.
 * Without `balance.buckles` or with `enabled: false` nobody has any.
 */
import { BalanceSchema, ItemSchema, NpcSchema } from '@ronnage/content-schema';
import { z } from 'zod';
import type { GameModule } from '../../core';
import { temperCommand } from './commands';
import './events';
import { subscribeBuckles } from './subscriptions';
import { BUCKLES_MODULE_ID } from './types';

export {
  BUCKLES_COMMANDS,
  BUCKLES_ERRORS,
  BUCKLES_MODULE_ID,
  type BucklesError,
  type BuckleTemperPayload,
} from './types';

export const bucklesModule: GameModule = {
  id: BUCKLES_MODULE_ID,
  dependsOn: ['npc', 'inventory', 'vitals', 'presence', 'progression'],
  contentSchemas: {
    items: z.record(z.string(), ItemSchema),
    npcs: z.record(z.string(), NpcSchema),
    balance: z.looseObject({ buckles: BalanceSchema.shape.buckles }),
  },
  commands: [temperCommand],
  subscribe: subscribeBuckles,
};
