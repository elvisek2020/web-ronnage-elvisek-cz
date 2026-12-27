/**
 * `locomotion` (M4.5, ADR 0016, docs/modules/locomotion.md): running. Holds each player's run
 * intent and the combat lockout and turns them into the `movement` speed factor
 * (`setSpeedFactor`): `balance.movement.run_factor` while running, 1 otherwise. A change while
 * walking re-times the running path (no new A*).
 */
import { BalanceSchema } from '@ronnage/content-schema';
import { z } from 'zod';
import type { GameModule } from '../../core';
import './events';
import { setRunCommand } from './commands';
import { Run } from './components';
import { subscribeLocomotion } from './subscriptions';
import { unlockSystem } from './systems';

export { Run } from './components';
export { runStateOf } from './api';
export { setWadeStep } from './apply'; // P1
export {
  LOCOMOTION_COMMANDS,
  LOCOMOTION_ERRORS,
  type LocomotionError,
  type RunState,
  type SetRunPayload,
} from './types';

export const locomotionModule: GameModule = {
  id: 'locomotion',
  // M7 (ADR 0031): `skills` (a skill hit locks running like a swing).
  dependsOn: ['movement', 'presence', 'vitals', 'combat', 'skills'],
  contentSchemas: {
    balance: z.looseObject({ movement: BalanceSchema.shape.movement }),
  },
  components: [Run],
  commands: [setRunCommand],
  systems: [unlockSystem],
  subscribe: subscribeLocomotion,
};
