/**
 * `quests` (M6.1, ADR 0051, docs/milestones/M6.1.md §6, docs/modules/quests.md): the quest log of each
 * player: accepting and abandoning, progress from kills, talks, places, stones and objects, and the
 * hand-in as ONE inventory transaction. The state lives here, a completion lives in the DB. No random
 * numbers, no marks (the client computes them with `@ronnage/shared` `quests.ts`). Without the bundle
 * part `quests` the module does nothing. `npc` and `loot` never import it: it feeds the dialogue
 * conditions through `registerDialogueFacts` and hears of kills through `loot.kill_shares`.
 */
import { ZoneSchema } from '@ronnage/content-schema';
import { z } from 'zod';
import type { GameModule } from '../../core';
import { questCommands } from './commands';
import { PendingTurnIn, QuestLog, QuestUse } from './components';
import './events';
import { subscribeQuests } from './subscriptions';
import { processSystem, scanSystem, useSystem } from './systems';
import { QUESTS_MODULE_ID } from './types';

export { PendingTurnIn, QuestLog, QuestUse } from './components';
export { isHuntComing, openHuntsOf } from './hunt';
export { isAsked } from './progress';
export { isUsingQuestObject, questDayOf, questLogOf, questUseStateOf, questWhoOf } from './api';
export {
  questKeyOf,
  QUESTS_COMMANDS,
  QUESTS_ERRORS,
  QUESTS_MODULE_ID,
  QUESTS_SYSTEMS,
  SIM_QUEST_USE_END_REASONS,
  type QuestAbandonPayload,
  type QuestAcceptPayload,
  type QuestCancelUsePayload,
  type QuestDayChangedPayload,
  type QuestRestorePayload,
  type QuestRow,
  type QuestsError,
  type QuestTurnInFailure,
  type QuestTurnInPayload,
  type QuestUnpaidRow,
  type QuestUsePayload,
  type QuestUseState,
  type SimQuestUseEndReason,
} from './types';

export const questsModule: GameModule = {
  id: QUESTS_MODULE_ID,
  dependsOn: [
    'party', // D1: a kill counts for friends with a hand in it
    'presence',
    'spatial',
    'vitals',
    'progression',
    'inventory',
    'spawn',
    'lamps', // P3: a channel lights them
    'loot',
    'discovery',
    'travel',
    'movement',
    'combat',
    'skills',
    'rest',
    'gm',
    'npc',
    'encounters', // R2.4: who may call a creature of its own, and who has beaten it
    'events', // R2.3: objects of a step, parts in an event
    'branches', // R3: the objective `answer`
  ],
  // `content.quests` is optional like `content.events`: read it from the context, never require it.
  contentSchemas: {
    zones: z.record(z.string(), ZoneSchema),
  },
  components: [QuestLog, QuestUse, PendingTurnIn],
  commands: questCommands,
  systems: [processSystem, useSystem, scanSystem],
  subscribe: subscribeQuests,
};
