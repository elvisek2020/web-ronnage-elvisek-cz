/**
 * `branches` (R3, ADR 0093, docs/modules/branches.md): the answer of a character and which button is which skill with it. It only knows and
 * tells: `skills` asks `skillFormOf` when a button is used, `encounters` lends an answer for a fight, `npc` and `quests` ask for the own one.
 */
import { ClassSchema } from '@ronnage/content-schema';
import { z } from 'zod';
import type { GameModule } from '../../core';
import './events';
import { chooseCommand, learnCommand, lendCommand, restoreCommand } from './commands';
import { Branch } from './components';
import { BRANCHES_MODULE_ID } from './types';

export { Branch } from './components';
export {
  answerNowOf,
  branchStateOf,
  isBranchSkill,
  lendForTrial,
  ownAnswerOf,
  placesBetween,
  ranksOf,
  seenAnswerOf,
  skillFormOf,
  skillPlaceOf,
} from './api';
export {
  BRANCHES_COMMANDS,
  BRANCHES_ERRORS,
  type BranchChangeCause,
  type BranchChoosePayload,
  type BranchesError,
  type BranchLearnPayload,
  type BranchLendPayload,
  type BranchRestorePayload,
  type BranchState,
  type SimAnswerLender,
} from './types';

export const branchesModule: GameModule = {
  id: BRANCHES_MODULE_ID,
  dependsOn: ['presence'],
  // `content.branches` is optional like `content.encounters`: read it from the context, never require it.
  contentSchemas: { classes: z.record(z.string(), ClassSchema) },
  components: [Branch],
  commands: [chooseCommand, learnCommand, restoreCommand, lendCommand],
};
