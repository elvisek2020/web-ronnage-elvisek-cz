/**
 * `tide` (P1, ADR 0095, docs/modules/tide.md): what the water of a zone with a tide does to whoever stands in it. When the sea comes follows
 * from the world time (`tideAt` of @ronnage/shared), where it works from the map (`map.tide`). It slows and it carries; it never closes ground,
 * never hurts, never touches creatures and never carries bots. Without `zone.tide` and `balance.tide` it does nothing. Not persisted.
 */
import { BalanceSchema, ZoneSchema } from '@ronnage/content-schema';
import { z } from 'zod';
import type { GameModule } from '../../core';
import './events';
import { TideRide, TideWait } from './components';
import { subscribeTide } from './subscriptions';
import { waterSystem } from './systems';
import { TIDE_MODULE_ID } from './types';

export { isRiding, tideCarryOf, tideGroundFor, tideNowIn } from './api';
export { TideRide, TideWait } from './components';
export { TIDE_MODULE_ID, TIDE_SYSTEMS } from './types';

export const tideModule: GameModule = {
  id: TIDE_MODULE_ID,
  // `npc`: the world time and who talks; `hazards`: who is away (`HazardShelter`); the rest: who does something and is never carried.
  dependsOn: [
    ...['spatial', 'movement', 'locomotion', 'presence', 'progression', 'gm', 'vitals', 'rest'],
    ...['combat', 'loot', 'skills', 'travel', 'quests', 'npc', 'hazards'],
  ],
  contentSchemas: {
    zones: z.record(z.string(), ZoneSchema),
    balance: z.looseObject({ tide: BalanceSchema.shape.tide }),
  },
  components: [TideWait, TideRide],
  commands: [],
  systems: [waterSystem],
  subscribe: subscribeTide,
};
