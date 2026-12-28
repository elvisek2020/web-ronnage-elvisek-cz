/**
 * `loot` (M5, ADR 0028, docs/modules/loot.md): drops of killed mobs. Rolls the mob's drop table
 * (deterministic Rng derived from the sim seed, tick and mob), puts ground drops next to the
 * corpse, tracks loot rights (the top damage dealer owns the drops for `balance.loot.protect_s`),
 * despawns them, and turns pickups (`loot.pickup`, `loot.pickup_nearest`, with an approach walk
 * like an attack) into inventory mutations.
 */
import { BalanceSchema, DropTableSchema, ItemSchema, MobSchema } from '@ronnage/content-schema';
import { z } from 'zod';
import type { GameModule } from '../../core';
import './events';
import { autoPickupSystem, setAutoCommand } from './auto-pickup';
import { pickupCommand, pickupNearestCommand } from './commands';
import { AutoLoot, DamageTally, Loot, LootApproach, LootDeferred } from './components';
import { subscribeLoot } from './subscriptions';
import { approachSystem, expireSystem } from './systems';

export { AutoLoot, DamageTally, Loot, LootApproach, LootDeferred } from './components';
export { autoLootEnabled, lootCount, lootOf, mayPickUp } from './api';
export { dropsToFetch, HELPER_REACH_M, registerHelper, type HelperOf } from './helper'; // D2
export {
  LOOT_COMMANDS,
  LOOT_ERRORS,
  LOOT_MODULE_ID,
  type LootError,
  type LootRemovalReason,
  type PickupNearestPayload,
  type PickupPayload,
  type SetAutoLootPayload,
} from './types';

export const lootModule: GameModule = {
  id: 'loot',
  dependsOn: [
    'spatial',
    'movement',
    'presence',
    'vitals',
    'combat',
    'spawn',
    'progression',
    'party',
    'inventory',
  ],
  contentSchemas: {
    mobs: z.record(z.string(), MobSchema),
    items: z.record(z.string(), ItemSchema),
    drop_tables: z.record(z.string(), DropTableSchema),
    balance: z.looseObject({
      loot: BalanceSchema.shape.loot,
      currency: BalanceSchema.shape.currency,
    }),
  },
  components: [Loot, DamageTally, LootApproach, AutoLoot, LootDeferred],
  commands: [pickupCommand, pickupNearestCommand, setAutoCommand],
  systems: [approachSystem, autoPickupSystem, expireSystem],
  subscribe: subscribeLoot,
};
