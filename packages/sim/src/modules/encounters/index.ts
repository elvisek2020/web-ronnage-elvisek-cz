/**
 * `encounters` (R2.4, ADR 0090, docs/modules/encounters.md): a fight that belongs to one character. Whoever has a quest or a contract for
 * it calls its creature at a place of the world; nobody else sees it, is struck by it or can strike it (`presence.Private`, `mayMeet` of
 * `aoi`). The creature has no brain of `ai`: the phases of `content/encounters/*.yaml` say what it does and when. Nothing is
 * stored. HN, PV1 (ADR 0103): it may have a skin that opens for a while, listen for noise, let things fall on ropes, count the draughts and take the level
 * of its caller. Without the bundle part `encounters` the module does nothing.
 */
import { BalanceSchema, MobSchema, SkillSchema, ZoneSchema } from '@ronnage/content-schema';
import { z } from 'zod';
import type { GameModule } from '../../core';
import { awayCommand, cancelCommand, startCommand } from './commands';
import { EncounterRun } from './components';
import './events';
import { leadSystem } from './lead';
import { subscribeEncounters } from './subscriptions';
import { ENCOUNTERS_MODULE_ID } from './types';

export { encounterFighters, encounterStateOf } from './api';
export {
  type EncounterDrop,
  EncounterRun,
  type EncounterSilence,
  type EncounterTurn,
} from './components';
export { beginPull, fightOn, isRope, pullRope, ropeToPull } from './drops';
export { registerEncounterNeed, type EncounterNeed } from './needs';
export {
  ENCOUNTERS_COMMANDS,
  ENCOUNTERS_ERRORS,
  ENCOUNTERS_MODULE_ID,
  ENCOUNTERS_SYSTEMS,
  SIM_ENCOUNTER_NEWS,
  SIM_ENCOUNTER_NOISES,
  SIM_ENCOUNTER_RESULTS,
  type EncounterAwayPayload,
  type EncounterCancelPayload,
  type EncounterNoise,
  type EncountersError,
  type EncounterStartPayload,
  type EncounterView,
  type RopeAnswer,
  type SimEncounterNews,
  type SimEncounterResult,
} from './types';

export const encountersModule: GameModule = {
  id: ENCOUNTERS_MODULE_ID,
  // `travel`: a way through a portal ends the fight; `effects` and `hazards`: his knees and his embers.
  dependsOn: [
    'spatial',
    'movement',
    'presence',
    'vitals',
    'combat',
    'effects',
    'spawn',
    'hazards',
    'marks',
    'skills',
    'ai',
    'rest',
    'travel',
    'branches', // R3: a fight lends an answer
    'party', // D1: nobody is in step in a fight of his own
    'progression', // PV1: the level of the caller
    'inventory', // PV1: how many draughts go down
  ],
  // `content.encounters` is optional like `content.quests`: read it from the context, never require it.
  contentSchemas: {
    mobs: z.record(z.string(), MobSchema),
    skills: z.record(z.string(), SkillSchema),
    zones: z.record(z.string(), ZoneSchema),
    balance: z.looseObject({ marks: BalanceSchema.shape.marks }),
  },
  components: [EncounterRun],
  commands: [startCommand, awayCommand, cancelCommand],
  systems: [leadSystem],
  subscribe: subscribeEncounters,
};
