/**
 * `combat`: tab-target selection and auto-attack (docs/modules/combat.md). Players use the
 * `combat.target` / `combat.attack` commands, mobs `startAutoAttack` from `ai`; damage goes through
 * `applyDamage` of `vitals`.
 */
import { BalanceSchema } from '@ronnage/content-schema';
import { z } from 'zod';
import type { GameModule } from '../../core';
import './events';
import { attackCommand, targetCommand } from './commands';
import { AutoAttack, SwingTimer, Target } from './components';
import { subscribeCombat } from './subscriptions';
import { combatSystem } from './systems';

export { AutoAttack, SwingTimer, Target } from './components';
export {
  autoAttackTargetOf,
  delaySwing,
  isAutoAttacked,
  isInReach,
  startAutoAttack,
  stopAutoAttack,
} from './api';
export {
  isAttackHeld,
  planApproach,
  registerApproachHold,
  registerAttackHold,
  type ApproachHold,
  type ApproachOptions,
  type ApproachPlan,
  type ApproachStep,
} from './approach';
export {
  COMBAT_COMMANDS,
  COMBAT_ERRORS,
  COMBAT_SECTION,
  type AttackPayload,
  type AutoAttackStopReason,
  type CombatError,
  type TargetPayload,
} from './types';

export const combatModule: GameModule = {
  id: 'combat',
  dependsOn: ['spatial', 'movement', 'vitals'],
  contentSchemas: {
    balance: z.looseObject({ combat: BalanceSchema.shape.combat }),
  },
  components: [Target, AutoAttack, SwingTimer],
  commands: [targetCommand, attackCommand],
  systems: [combatSystem],
  subscribe: subscribeCombat,
};
