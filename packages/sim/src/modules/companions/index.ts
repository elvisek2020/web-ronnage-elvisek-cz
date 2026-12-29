/**
 * `companions` (D2, ADR 0100, docs/modules/companions.md): somebody of the story who goes with whoever is alone, one per player, in memory only. He strikes nobody
 * and nobody strikes him: his entity is `Private` to his friend and has no `Mob`, no health and no side. He throws one pebble, gives his friend something to eat (K1,
 * ADR 0104), brings what lies around and refuses some ground. Without `balance.companions` or with `enabled: false` there is nobody.
 */
import { BalanceSchema } from '@ronnage/content-schema';
import { z } from 'zod';
import type { GameModule } from '../../core';
import { awayCommand, leaveCommand, orderCommand } from './commands';
import './events';
import { leadSystem } from './lead';
import { subscribeCompanions } from './subscriptions';
import { COMPANIONS_MODULE_ID } from './types';

export {
  companionOf,
  companionsOut,
  hasCompany,
  prepareCompanions,
  registerCompany,
  type HasCompany,
} from './api';
export {
  COMPANIONS_COMMANDS,
  COMPANIONS_ERRORS,
  COMPANIONS_MODULE_ID,
  COMPANIONS_SYSTEMS,
  PEBBLE_SKILL_ID,
  type CompanionAwayPayload,
  type CompanionChange,
  type CompanionFood,
  type CompanionLeavePayload,
  type CompanionMoodName,
  type CompanionOrderName,
  type CompanionOrderPayload,
  type CompanionsError,
  type CompanionView,
} from './types';

export const companionsModule: GameModule = {
  id: COMPANIONS_MODULE_ID,
  dependsOn: [
    'spatial',
    'hazards', // no food in the fire
    'presence',
    'party', // with a second player he sits at home
    'movement',
    'vitals',
    'combat', // the pebble
    'skills',
    'effects',
    'marks', // he steps out of them
    'spawn',
    'loot',
    'travel',
    'encounters',
    'events', // nothing at their creatures
    'npc',
    'quests',
  ],
  // `content.companions` is optional like `content.quests`: read it through `activeCompanions`, never require it.
  contentSchemas: { balance: z.looseObject({ companions: BalanceSchema.shape.companions }) },
  commands: [orderCommand, awayCommand, leaveCommand],
  systems: [leadSystem],
  subscribe: subscribeCompanions,
};
