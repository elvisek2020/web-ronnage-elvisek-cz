/**
 * `effects` (M7, ADR 0031, docs/modules/effects.md): timed effects of skills on entities - buffs
 * and debuffs (multiplicative stat factors, slows, roots) and damage/heal over time. Feeds the
 * composed factors into `vitals` (`setStatModifiers`, `setRegenFactor(…, 'effects')`) and
 * `movement` (`setSpeedFactor(…, 'effects')`, root = `setImmobile(…, 'effects')`). Not persisted.
 */
import { BalanceSchema } from '@ronnage/content-schema';
import { z } from 'zod';
import type { GameModule } from '../../core';
import './events';
import { ActiveEffects, StaggerGuard } from './components';
import { subscribeEffects } from './subscriptions';
import { effectsSystem } from './systems';

export { ActiveEffects, StaggerGuard } from './components';
export {
  applyEffect,
  cleanse,
  clearEffects,
  effectFactorsOf,
  effectKey,
  effectsOf,
  isRooted,
  isStaggered,
  isStopped,
  removeEffect,
  renewEffect,
  spendSwallow,
} from './api';
export {
  EFFECTS_MODULE_ID,
  EFFECTS_SECTION,
  type ActiveEffect,
  type ActiveEffectKind,
  type EffectRemoveReason,
  type EffectSpec,
  type Hold,
} from './types';

export const effectsModule: GameModule = {
  id: 'effects',
  dependsOn: ['spatial', 'movement', 'presence', 'vitals'],
  contentSchemas: {
    balance: z.looseObject({ skills: BalanceSchema.shape.skills }),
  },
  components: [ActiveEffects, StaggerGuard],
  systems: [effectsSystem],
  subscribe: subscribeEffects,
};
