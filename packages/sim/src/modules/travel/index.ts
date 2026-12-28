/**
 * `travel` (M6.2, ADR 0040, docs/modules/travel.md): fast travel between discovered waystones
 * (channel, interrupts, cooldown, landing ring) and the respawn point choice after death. Moves
 * entities only through the additive public `movement.teleport`; reads discoveries through the
 * `discovery` queries. The `gm` module is untouched.
 */
import { BalanceSchema, ZoneSchema } from '@ronnage/content-schema';
import { z } from 'zod';
import type { GameModule } from '../../core';
import './events';
import { cancelCommand, jumpCommand, portalCommand, startCommand } from './commands';
import { LastDeath, TravelChannel, TravelCooldown } from './components';
import { meetCommand } from './meet';
import { subscribeTravel } from './subscriptions';
import { channelSystem } from './systems';

export { LastDeath, TravelChannel, TravelCooldown } from './components';
export { isTravelling, travelStateOf } from './api';
export { isPortalOpen, registerPortalGate, type PortalGate } from './gate'; // R2.4
export {
  SIM_TRAVEL_END_REASONS,
  TRAVEL_COMMANDS,
  TRAVEL_ERRORS,
  TRAVEL_JUMP_ERRORS,
  type SimTravelEndReason,
  type TravelCancelPayload,
  type TravelError,
  type TravelJumpPayload,
  type TravelMeetPayload,
  type TravelPortalPayload,
  type TravelStartPayload,
  type TravelState,
} from './types';

export const travelModule: GameModule = {
  id: 'travel',
  dependsOn: [
    'spatial',
    'presence',
    'movement',
    'vitals',
    'combat',
    'rest',
    'skills',
    'discovery',
    'party',
  ],
  contentSchemas: {
    zones: z.record(z.string(), ZoneSchema),
    balance: z.looseObject({ world: BalanceSchema.shape.world, regen: BalanceSchema.shape.regen }),
  },
  components: [TravelChannel, TravelCooldown, LastDeath],
  commands: [startCommand, portalCommand, cancelCommand, jumpCommand, meetCommand],
  systems: [channelSystem],
  subscribe: subscribeTravel,
};
