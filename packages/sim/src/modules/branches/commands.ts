import { BRANCH_LIMITS, BranchAnswerSchema } from '@ronnage/content-schema';
import { z } from 'zod';
import type { CommandHandler, CommandResult } from '../../core';
import { Player } from '../presence';
import { ranksOf, writeBranch } from './api';
import {
  BRANCHES_COMMANDS,
  BRANCHES_ERRORS,
  type BranchChoosePayload,
  type BranchesError,
  type BranchLearnPayload,
  type BranchLendPayload,
  type BranchRestorePayload,
} from './types';

const OK: CommandResult = { ok: true };
const reject = (reason: BranchesError): CommandResult => ({ ok: false, reason });
/** A trusted command with an actor; no client can send one. */
const FORBIDDEN: CommandResult = { ok: false, reason: 'forbidden' };

const EntityIdSchema = z.number().int().min(1);
const Rank = z.number().int().min(1).max(BRANCH_LIMITS.maxRanks);

const ChooseSchema = z.strictObject({ answer: BranchAnswerSchema });
const LearnSchema = z.strictObject({ rank: Rank });
const RestoreSchema = z.strictObject({
  entity: EntityIdSchema,
  answer: BranchAnswerSchema,
  rank: Rank,
});
const LendSchema = RestoreSchema.extend({ answer: BranchAnswerSchema.nullable() });

/** R3.1: nobody asks yet. The checks of docs/milestones/R3.md §4.3 and the effect come with the trial (lane „rules“, step Z2). */
const asleep =
  (schema: z.ZodType): CommandHandler['handle'] =>
  ({ actor, payload }, { world }) => {
    const isCharacter = actor !== null && world.exists(actor) && world.has(actor, Player);
    if (!isCharacter || !schema.safeParse(payload).success) return reject(BRANCHES_ERRORS.invalid);
    return reject(BRANCHES_ERRORS.unavailable);
  };

export const chooseCommand: CommandHandler<BranchChoosePayload> = {
  type: BRANCHES_COMMANDS.choose,
  handle: asleep(ChooseSchema),
};
export const learnCommand: CommandHandler<BranchLearnPayload> = {
  type: BRANCHES_COMMANDS.learn,
  handle: asleep(LearnSchema),
};

/** The stored answer of a character that has just entered. A rank the content no longer has counts as its last one. */
export const restoreCommand: CommandHandler<BranchRestorePayload> = {
  type: BRANCHES_COMMANDS.restore,
  handle({ actor, payload }, ctx) {
    if (actor !== null) return FORBIDDEN;
    const parsed = RestoreSchema.safeParse(payload);
    if (!parsed.success || !ctx.world.exists(parsed.data.entity))
      return reject(BRANCHES_ERRORS.invalid);
    const { entity, answer, rank } = parsed.data;
    const ranks = ranksOf(ctx, entity);
    if (ranks === 0) return reject(BRANCHES_ERRORS.unavailable);
    writeBranch(ctx, entity, 'restore', { answer, rank: Math.min(rank, ranks) });
    return OK;
  },
};

/**
 * Staff lends itself an answer. At any level: the level of the old button counts, so somebody of level 14 has the buttons whose place it
 * knows. Lent again = the newer one counts.
 */
export const lendCommand: CommandHandler<BranchLendPayload> = {
  type: BRANCHES_COMMANDS.lend,
  handle({ actor, payload }, ctx) {
    if (actor !== null) return FORBIDDEN;
    const parsed = LendSchema.safeParse(payload);
    if (!parsed.success || !ctx.world.exists(parsed.data.entity))
      return reject(BRANCHES_ERRORS.invalid);
    const { entity, answer, rank } = parsed.data;
    const ranks = ranksOf(ctx, entity);
    if (answer !== null && ranks === 0) return reject(BRANCHES_ERRORS.unavailable);
    writeBranch(ctx, entity, 'staff', {
      staff: answer === null ? null : { answer, rank: Math.min(rank, ranks) },
    });
    return OK;
  },
};
