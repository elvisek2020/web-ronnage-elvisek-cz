/**
 * `ai`: mob behaviour - wandering, aggro, fighting back, leash and reset (docs/modules/ai.md).
 * Moves mobs with `planMove` (movement) and fights with `startAutoAttack` (combat).
 */
import { BalanceSchema, MobSchema } from '@ronnage/content-schema';
import { z } from 'zod';
import type { GameModule } from '../../core';
import { Brain } from './components';
import { subscribeAi } from './subscriptions';
import { thinkSystem } from './systems';

export { Brain, type BrainState } from './components';
export { AI_THINK_SECTION } from './constants';

export const aiModule: GameModule = {
  id: 'ai',
  dependsOn: ['spatial', 'movement', 'vitals', 'combat', 'spawn'],
  contentSchemas: {
    mobs: z.record(z.string(), MobSchema),
    balance: z.looseObject({ ai: BalanceSchema.shape.ai }),
  },
  components: [Brain],
  systems: [thinkSystem],
  subscribe: subscribeAi,
};
