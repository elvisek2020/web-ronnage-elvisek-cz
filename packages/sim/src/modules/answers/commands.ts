import { type BranchAnswer, BranchAnswerSchema, BRANCH_LIMITS } from '@ronnage/content-schema';
import { nextRankOf } from '@ronnage/shared';
import { z } from 'zod';
import type { CommandHandler, CommandResult, EntityId, SimContext } from '../../core';
import { branchStateOf, giveAnswer, learnRank, ranksOf } from '../branches';
import { encounterStateOf } from '../encounters';
import { isInventoryBusy, planExchange, requestMutation } from '../inventory';
import { teacherStateOf } from '../npc';
import { Player } from '../presence';
import { Level, progressOf, spendSp } from '../progression';
import { isAsked } from '../quests';
import { InZone, Position } from '../spatial';
import { Dead, isInCombat } from '../vitals';
import {
  ANSWERS_COMMANDS,
  ANSWERS_ERRORS,
  type AnswerChoosePayload,
  type AnswerLearnPayload,
  type AnswersError,
} from './types';

const OK: CommandResult = { ok: true };
const reject = (reason: AnswersError): CommandResult => ({ ok: false, reason });

const ChooseSchema = z.strictObject({ answer: BranchAnswerSchema });
const LearnSchema = z.strictObject({
  rank: z.number().int().min(1).max(BRANCH_LIMITS.maxRanks),
});

/** What both ask first, in the order of `ANSWERS_ERRORS`; null = go on. */
function refusalOf(ctx: SimContext, entity: EntityId): AnswersError | null {
  const { world, content } = ctx;
  if (!content.branches?.question || ranksOf(ctx, entity) === 0) return ANSWERS_ERRORS.unavailable;
  if ((world.get(entity, Level)?.level ?? 1) < content.branches.level) return ANSWERS_ERRORS.level;
  if (world.has(entity, Dead)) return ANSWERS_ERRORS.dead;
  if (isInCombat(ctx, entity)) return ANSWERS_ERRORS.in_combat;
  // A candle on its way to the database is a change of the bag, too.
  if (encounterStateOf(ctx, entity) !== null || isInventoryBusy(world, entity)) {
    return ANSWERS_ERRORS.busy;
  }
  return null;
}

/** The lamp is the object of the fights that lend an answer. */
function isAtLamp({ world, content }: SimContext, entity: EntityId): boolean {
  const at = world.get(entity, Position);
  const zoneId = world.get(entity, InZone)?.zoneId;
  return (
    at !== undefined &&
    Object.values(content.encounters ?? {}).some(
      ({ lends, zone, object }) =>
        lends !== undefined &&
        zone === zoneId &&
        Math.hypot(object.at.x - at.x, object.at.z - at.z) <= object.use_radius_m,
    )
  );
}

const isCharacter = ({ world }: SimContext, actor: EntityId | null): actor is EntityId =>
  actor !== null && world.exists(actor) && world.has(actor, Player);

/** Another answer costs a candle: first the bag, the answer when the database has taken it (`subscriptions.ts`). */
function burnCandle(ctx: SimContext, entity: EntityId, answer: BranchAnswer): CommandResult {
  const candle = ctx.content.branches?.question?.candle ?? '';
  const plan = planExchange(ctx, entity, [{ itemId: candle, qty: 1 }], []);
  if (!plan.ok) return reject(ANSWERS_ERRORS.no_candle);
  const sourceRef = `answer:${answer}`;
  const asked = requestMutation(ctx, entity, { reason: 'use', ops: plan.ops, sourceRef, answer });
  return asked.ok ? OK : reject(ANSWERS_ERRORS.busy);
}

/**
 * `branch_choose {answer}` at the lamp. The first answer is free as long as there is none: quest and character have two writers, and after a crash
 * between them somebody could stand there with a finished quest and no answer.
 */
export const chooseCommand: CommandHandler<AnswerChoosePayload> = {
  type: ANSWERS_COMMANDS.choose,
  handle({ actor, payload }, ctx) {
    const parsed = ChooseSchema.safeParse(payload);
    if (!isCharacter(ctx, actor) || !parsed.success) return reject(ANSWERS_ERRORS.invalid);
    const refusal = refusalOf(ctx, actor);
    if (refusal !== null) return reject(refusal);
    if (!isAtLamp(ctx, actor)) return reject(ANSWERS_ERRORS.too_far);
    if (!isAsked(ctx, actor)) return reject(ANSWERS_ERRORS.not_tried);
    const { answer } = parsed.data;
    const own = branchStateOf(ctx.world, actor)?.answer ?? null;
    if (own === answer) return reject(ANSWERS_ERRORS.same_answer);
    if (own !== null) return burnCandle(ctx, actor, answer);
    giveAnswer(ctx, actor, answer);
    return OK;
  },
};

/**
 * `branch_learn {rank}` in an open talk with whoever teaches it (`npc.answers`): the next button of the own answer, behind the buttons the next rule (P6, only
 * as far as `open_ranks`, and from its level on), whose price the player has seen. Points and rank change in one step.
 */
export const learnCommand: CommandHandler<AnswerLearnPayload> = {
  type: ANSWERS_COMMANDS.learn,
  handle({ actor, payload }, ctx) {
    const parsed = LearnSchema.safeParse(payload);
    if (!isCharacter(ctx, actor) || !parsed.success) return reject(ANSWERS_ERRORS.invalid);
    const refusal = refusalOf(ctx, actor);
    if (refusal !== null) return reject(refusal);
    const { world, content } = ctx;
    const { answer, rank } = branchStateOf(world, actor) ?? { answer: null, rank: 0 };
    if (answer === null) return reject(ANSWERS_ERRORS.no_answer);
    if (teacherStateOf(world, content, actor) !== 'ok') return reject(ANSWERS_ERRORS.no_teacher);
    const { classId } = world.require(actor, Player);
    const next = nextRankOf(content.branches, classId, { answer, rank });
    if (next?.rank !== parsed.data.rank) return reject(ANSWERS_ERRORS.not_next);
    if ((world.get(actor, Level)?.level ?? 1) < (next.level ?? 0)) {
      return reject(ANSWERS_ERRORS.level);
    }
    if ((progressOf(world, content, actor)?.sp ?? 0) < next.sp) {
      return reject(ANSWERS_ERRORS.no_sp);
    }
    // Before the rank: whoever hears of the button (the room, which saves it) finds the points gone already.
    spendSp(ctx, actor, next.sp);
    learnRank(ctx, actor, next.rank);
    return OK;
  },
};
