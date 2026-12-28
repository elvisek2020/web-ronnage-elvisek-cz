/**
 * `party` (D1, ADR 0099, docs/modules/party.md): „Družina“, a bond of up to three characters without a leader, in memory only. It knows who goes with whom, who had a hand
 * in a kill, whose turn it is and beside whom somebody is in step, never a level: `progression`, `loot`, `quests` and `travel` ask it and stand above.
 * Without `balance.party` or with `enabled: false` nobody has a bond.
 */
import { BalanceSchema } from '@ronnage/content-schema';
import { z } from 'zod';
import type { GameModule } from '../../core';
import {
  againCommand,
  answerCommand,
  inviteCommand,
  leaveCommand,
  removeCommand,
} from './commands';
import { Hands, StepsWith } from './components';
import './events';
import { subscribeParty, watchSystem } from './subscriptions';
import { PARTY_MODULE_ID } from './types';

export { crewOf, partyInviteOf, partyOf, stepsWith, withAHand } from './api';
export { registerBondGate, type BondGate } from './bonds';
export { refuseParty, registerStepGate, setStep, stepRefusal, type StepGate } from './step';
export { takeTurn, type TurnKind } from './turns';
export {
  PARTY_COMMANDS,
  PARTY_ERRORS,
  PARTY_MODULE_ID,
  type PartyAgainPayload,
  type PartyAnswerPayload,
  type PartyError,
  type PartyInviteEnd,
  type PartyInvitePayload,
  type PartyInviteView,
  type PartyLeaveReason,
  type PartyMemberView,
  type PartyRemovePayload,
  type PartyRequestName,
  type PartyStepEnd,
} from './types';

export const partyModule: GameModule = {
  id: PARTY_MODULE_ID,
  dependsOn: ['spatial', 'presence', 'vitals'],
  contentSchemas: { balance: z.looseObject({ party: BalanceSchema.shape.party }) },
  components: [Hands, StepsWith],
  commands: [inviteCommand, answerCommand, leaveCommand, removeCommand, againCommand],
  systems: [watchSystem],
  subscribe: subscribeParty,
};
