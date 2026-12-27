/**
 * `lamps` (P3, docs/milestones/T2.md §4.5): lamps anybody may light (`zone.lamps`) and what a creature leaves out while all of a group burn. It
 * only keeps them burning and answers: the channel is `quests` (`quest_use`), who asks before a skill is `ai`. Not persisted.
 */
import { ZoneSchema } from '@ronnage/content-schema';
import { z } from 'zod';
import type { GameModule } from '../../core';
import './events';
import { burnSystem } from './systems';
import { LAMPS_MODULE_ID } from './types';

export { isLamp, isQuieted, lampsIn, lampToLight, lightLamp } from './api';
export { LAMPS_MODULE_ID, type LampAnswer, type LampsView } from './types';

export const lampsModule: GameModule = {
  id: LAMPS_MODULE_ID,
  dependsOn: ['spatial', 'spawn'],
  contentSchemas: { zones: z.record(z.string(), ZoneSchema) },
  systems: [burnSystem],
};
