/**
 * `rest` (M4.8, ADR 0025, docs/modules/rest.md): sitting down to rest. A seated player character
 * regenerates HP and MP `balance.regen.sit_factor` times faster (`vitals.setRegenFactor`). Sitting
 * is refused while dead or in combat; an own attack in reach, a swing or damage taken and death
 * stand the character up in the same tick (M7: also an own skill use, a skill hit or a hostile
 * effect). M4.9: a seated character is held in place (`movement` `MoveHold`, holder `rest`), own
 * movement intents are refused (`held`) and never stand it up: stand up first. Not persisted.
 */
import { BalanceSchema } from '@ronnage/content-schema';
import { z } from 'zod';
import type { GameModule } from '../../core';
import './events';
import { sitCommand } from './commands';
import { Sitting } from './components';
import { subscribeRest } from './subscriptions';

export { Sitting } from './components';
export { isSitting, restStateOf } from './api';
export { REST_HOLD, standUp } from './standing';
export {
  REST_COMMANDS,
  REST_ERRORS,
  type RestError,
  type RestState,
  type SitChangeReason,
  type SitPayload,
} from './types';

export const restModule: GameModule = {
  id: 'rest',
  // M7 (ADR 0031): `effects` and `skills` (stand up on a skill use, a skill hit or a debuff;
  // sitting down interrupts a cast).
  dependsOn: ['movement', 'presence', 'vitals', 'combat', 'effects', 'skills'],
  contentSchemas: {
    balance: z.looseObject({ regen: BalanceSchema.shape.regen }),
  },
  components: [Sitting],
  commands: [sitCommand],
  subscribe: subscribeRest,
};
