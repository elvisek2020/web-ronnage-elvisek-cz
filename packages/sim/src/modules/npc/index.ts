/**
 * `npc` (M6, ADR 0049, docs/milestones/M6.md §9.1, docs/modules/npc.md): conversations of players
 * with the static people of a zone (`zone.npcs`): walking to them, dialogue nodes with conditions,
 * opening a trade, and everything that ends a conversation. NPCs are no entities, also not those who
 * walk (M6.5, docs/modules/walkers.md). It never imports `quests` (M6.1 depends on this module and feeds it through `registerDialogueFacts`).
 */
import {
  BalanceSchema,
  DialogueSchema,
  NpcSchema,
  ShopSchema,
  ZoneSchema,
} from '@ronnage/content-schema';
import { z } from 'zod';
import type { GameModule } from '../../core';
import './events';
import { cancelCommand, chooseCommand, closeCommand, interactCommand } from './commands';
import { NpcApproach, NpcSession } from './components';
import { subscribeChainFacts } from './chain-facts';
import { subscribeNpc } from './subscriptions';
import { approachSystem, leashSystem } from './systems';
import { subscribeWalkers, walkSystem, worldClockCommand } from './walk-system';

export { NpcApproach, NpcSession } from './components';
export {
  chestStateOf,
  dialogueViewOf,
  isTradingWith,
  keepsChestsFor,
  npcSessionOf,
  smithStateOf,
  teacherStateOf,
  tradeStateOf,
  type DialogueView,
} from './api';
export { registerDialogueFacts } from './facts';
export type { DialogueFactsProvider } from './state';
export { endTalkWithNobody } from './helpers'; // P4
export {
  npcAt,
  placeFor,
  placeOf,
  registerElsewhere,
  registerQuestsDone,
  walkerPoseOf,
  walkersOf,
  worldMsOf,
  type IsElsewhere,
  type QuestsDone,
  type WalkerView,
} from './walkers';
export {
  NPC_COMMANDS,
  NPC_ERRORS,
  NPC_MODULE_ID,
  NPC_WALK_COMMANDS,
  SIM_NPC_CLOSE_REASONS,
  type NpcCancelPayload,
  type NpcChoosePayload,
  type NpcClosePayload,
  type NpcError,
  type NpcInteractPayload,
  type NpcWorldClockPayload,
  type SimNpcCloseReason,
} from './types';

export const npcModule: GameModule = {
  id: 'npc',
  dependsOn: [
    'spatial',
    'presence',
    'movement',
    'vitals',
    'combat',
    'rest',
    'progression',
    'skills',
    'travel',
    'branches', // R3
  ],
  contentSchemas: {
    zones: z.record(z.string(), ZoneSchema),
    npcs: z.record(z.string(), NpcSchema),
    dialogues: z.record(z.string(), DialogueSchema),
    shops: z.record(z.string(), ShopSchema),
    balance: z.looseObject({
      npc: BalanceSchema.shape.npc,
      regen: BalanceSchema.shape.regen,
      chest: BalanceSchema.shape.chest,
    }),
  },
  components: [NpcSession, NpcApproach],
  commands: [interactCommand, chooseCommand, closeCommand, cancelCommand, worldClockCommand],
  systems: [approachSystem, leashSystem, walkSystem],
  subscribe(bus, ctx) {
    subscribeNpc(bus, ctx);
    subscribeChainFacts(bus, ctx);
    subscribeWalkers(bus, ctx);
  },
};
