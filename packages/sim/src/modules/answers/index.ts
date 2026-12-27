/**
 * `answers` (R3, ADR 0093, docs/modules/branches.md): the question at the old lamp. Whoever has tried both answers gives its own one, another one
 * costs a candle, and whoever teaches it (`npc.answers`) gives the next button for skill points. The answer itself lies in `branches`, far below: this
 * module stands on top of `quests` and `encounters`, whom it has to ask. Without `question` in content/branches.yaml nobody is asked.
 */
import { ClassSchema, ItemSchema } from '@ronnage/content-schema';
import { z } from 'zod';
import type { GameModule } from '../../core';
import { chooseCommand, learnCommand } from './commands';
import { UnheardCandle } from './components';
import './events';
import { subscribeAnswers } from './subscriptions';
import { ANSWERS_MODULE_ID } from './types';

export {
  ANSWERS_COMMANDS,
  ANSWERS_ERRORS,
  ANSWERS_MODULE_ID,
  type AnswerChoosePayload,
  type AnswerLearnPayload,
  type AnswersError,
} from './types';

export const answersModule: GameModule = {
  id: ANSWERS_MODULE_ID,
  dependsOn: [
    'spatial',
    'presence',
    'vitals',
    'progression',
    'inventory',
    'npc',
    'branches',
    'encounters',
    'quests',
  ],
  // `content.branches`, `encounters` and `quests` are optional: read them from the context, never require them.
  contentSchemas: {
    classes: z.record(z.string(), ClassSchema),
    items: z.record(z.string(), ItemSchema),
  },
  components: [UnheardCandle],
  commands: [chooseCommand, learnCommand],
  subscribe: subscribeAnswers,
};
