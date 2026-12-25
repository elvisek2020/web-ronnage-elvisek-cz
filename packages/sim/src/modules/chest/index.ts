/**
 * `chest` (M6.5, ADR 0083, docs/modules/chest.md): the chest of a character and the shared chest of its account, opened by a
 * keeper (`npc`). Every move is one `inventory` mutation with one chest, so the DB decides and the ledger records it; nothing
 * changes before the commit. No system: the window lives as long as the conversation.
 */
import { BalanceSchema, ItemSchema } from '@ronnage/content-schema';
import { z } from 'zod';
import type { GameModule } from '../../core';
import './events';
import { loadedCommand, moveCommand, putCommand, sortCommand, takeCommand } from './commands';
import { ChestView } from './components';
import { subscribeChest } from './subscriptions';
import { CHEST_MODULE_ID } from './types';

export { chestViewOf } from './api';
export { ChestView } from './components';
export {
  CHEST_COMMANDS,
  CHEST_ERRORS,
  CHEST_MODULE_ID,
  type ChestAction,
  type ChestChange,
  type ChestError,
  type ChestLoadedPayload,
  type ChestMovePayload,
  type ChestSortPayload,
  type ChestTransferPayload,
} from './types';

export const chestModule: GameModule = {
  id: CHEST_MODULE_ID,
  dependsOn: ['npc', 'inventory', 'vitals', 'presence', 'progression'],
  contentSchemas: {
    items: z.record(z.string(), ItemSchema),
    balance: z.looseObject({
      chest: BalanceSchema.shape.chest,
      npc: BalanceSchema.shape.npc,
      inventory: BalanceSchema.shape.inventory,
    }),
  },
  components: [ChestView],
  commands: [putCommand, takeCommand, moveCommand, sortCommand, loadedCommand],
  subscribe: subscribeChest,
};
