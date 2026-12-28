import { BRANCH_LIMITS, BranchAnswerSchema } from '@ronnage/content-schema';
import { z } from 'zod';
import type { CommandHandler, CommandResult } from '../../core';
import { ranksOf, writeBranch } from './api';
import {
  BRANCHES_COMMANDS,
  BRANCHES_ERRORS,
  type BranchesError,
  type BranchLendPayload,
  type BranchRestorePayload,
} from './types';

const OK: CommandResult = { ok: true };
const reject = (reason: BranchesError): CommandResult => ({ ok: false, reason });
/** A trusted command with an actor; no client can send one. */
const FORBIDDEN: CommandResult = { ok: false, reason: 'forbidden' };

const EntityIdSchema = z.number().int().min(1);
const Rank = z.number().int().min(1);

const RestoreSchema = z.strictObject({
  entity: EntityIdSchema,
  answer: BranchAnswerSchema,
  rank: Rank,
});
const LendSchema = RestoreSchema.extend({
  answer: BranchAnswerSchema.nullable(),
  rank: Rank.max(BRANCH_LIMITS.maxRanks),
});

/**
 * The stored answer of a character that has just entered. Its rank is kept **whole**, also one the content does not have or has closed: it counts for
 * nothing more (`changedPlaces`, `ruleOf`), and the next save must not write a smaller one over what was paid for.
 */
export const restoreCommand: CommandHandler<BranchRestorePayload> = {
  type: BRANCHES_COMMANDS.restore,
  handle({ actor, payload }, ctx) {
    if (actor !== null) return FORBIDDEN;
    const parsed = RestoreSchema.safeParse(payload);
    if (!parsed.success || !ctx.world.exists(parsed.data.entity))
      return reject(BRANCHES_ERRORS.invalid);
    const { entity, answer, rank } = parsed.data;
    if (ranksOf(ctx, entity) === 0) return reject(BRANCHES_ERRORS.unavailable);
    writeBranch(ctx, entity, 'restore', { answer, rank });
    return OK;
  },
};

/**
 * Staff lends itself an answer, all ranks of the content, also the closed ones (`open_ranks`). At any level: the level of the old button counts, so somebody of level 14 has the buttons whose place it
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
