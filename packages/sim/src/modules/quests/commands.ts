/**
 * Commands of `quests` (docs/milestones/M6.1.md §6). Player intents (`quests.accept`, `turn_in`,
 * `abandon`, `use`) come from the messages of the same name; `restore`, `day_changed` and `cancel_use`
 * are the room's. The checks run in the order of the table there, the first failing one is the reason.
 */
import { FIND_OBJECT_ID, isContractId, QUEST_CONTENT_LIMITS } from '@ronnage/content-schema';
import { contractsOfDay, isReady, requirementsMet, rewardChoice } from '@ronnage/shared';
import { z } from 'zod';
import type { CommandHandler, CommandResult, EntityId, SimContext } from '../../core';
import { stopAutoAttack } from '../combat';
import { areFindsKnown, learnWaystone } from '../discovery';
import { beginPull, isRope, ropeToPull } from '../encounters';
import { eventObjectFor, isEventObject } from '../events';
import { bagCountOf } from '../inventory';
import { isLamp } from '../lamps';
import { LootApproach, LootDeferred } from '../loot';
import { stopMoving, stopSteering } from '../movement';
import { NpcApproach, npcSessionOf } from '../npc';
import { Player } from '../presence';
import { isSitting } from '../rest';
import { castingOf } from '../skills';
import { InZone, Position } from '../spatial';
import { isTravelling } from '../travel';
import { Dead, Health, isInCombat } from '../vitals';
import { questWhoOf } from './api';
import { PendingTurnIn, QuestLog, QuestUse } from './components';
import { openLogOf, removeActive, writeLog, writeProgress } from './log';
import { settle, settleAll } from './progress';
import { restoredLog } from './restore';
import { questsStateOf, taskOf } from './state';
import { announceCompletion, payXp } from './turn-in';
import {
  QUESTS_COMMANDS,
  QUESTS_ERRORS,
  type QuestAbandonPayload,
  type QuestAcceptPayload,
  type QuestCancelUsePayload,
  type QuestDayChangedPayload,
  type QuestRestorePayload,
  type QuestsError,
  type QuestTurnInPayload,
  type QuestUsePayload,
} from './types';
import { dropUnneededUse, findToUse, interruptUse, lampToUse, pointToUse } from './use';

const OK: CommandResult = { ok: true };
const reject = (reason: QuestsError): CommandResult => ({ ok: false, reason });
/** A trusted command with an actor; no client can send one. */
const FORBIDDEN: CommandResult = { ok: false, reason: 'forbidden' };

const Id = z.string().min(1).max(QUEST_CONTENT_LIMITS.maxIdLength);
const Count = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const EntityIdSchema = z.number().int().min(1);
const Period = z.string().regex(/^(?:\d{4}-\d{2}-\d{2})?$/);

const AcceptSchema = z.strictObject({ npcId: Id, questId: Id });
const TurnInSchema = z.strictObject({ npcId: Id, questId: Id, choice: Id.optional() });
const AbandonSchema = z.strictObject({ questId: Id });
const UseSchema = z.strictObject({
  objectId: Id,
  seq: z.number().int().min(0).max(0xffffffff).optional(),
});
const DaySchema = z.strictObject({ day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) });
const CancelUseSchema = z.strictObject({ entity: EntityIdSchema });
const RestoreSchema = z.strictObject({
  entity: EntityIdSchema,
  active: z.array(
    z.strictObject({
      questId: Id,
      period: Period,
      stage: Count,
      counts: z.record(z.string(), Count),
      points: z.record(z.string(), z.array(Count)),
      hunt: z.record(z.string(), Count).optional(), // M4.18
    }),
  ),
  done: z.array(Id),
  doneToday: z.array(z.strictObject({ questId: Id, period: Period })),
  unpaid: z.array(z.strictObject({ questId: Id, period: Period, xp: Count, sp: Count })),
  unknown: z.literal(true).optional(),
});

/** The actor when it is a player character of the living world, else null. */
function questerOf({ world }: SimContext, actor: EntityId | null): EntityId | null {
  if (actor === null || !world.exists(actor)) return null;
  return [Player, Position, InZone, Health].every((def) => world.has(actor, def)) ? actor : null;
}

export const acceptCommand: CommandHandler<QuestAcceptPayload> = {
  type: QUESTS_COMMANDS.accept,
  handle(command, ctx) {
    const { world, content, bus } = ctx;
    const entity = questerOf(ctx, command.actor);
    const parsed = AcceptSchema.safeParse(command.payload);
    if (entity === null || !parsed.success) return reject(QUESTS_ERRORS.invalid);
    const { npcId, questId } = parsed.data;
    const { quests } = content;
    const log = openLogOf(world, entity);
    const who = questWhoOf(world, entity);
    const isContract = isContractId(questId);
    if (!quests || !log || !who || (isContract && who.day === '')) {
      return reject(QUESTS_ERRORS.unavailable);
    }
    const task = taskOf(content, questId);
    if (!task) return reject(QUESTS_ERRORS.unknown_quest);
    if (world.has(entity, Dead)) return reject(QUESTS_ERRORS.dead);
    if (npcSessionOf(world, entity)?.npcId !== npcId) return reject(QUESTS_ERRORS.no_session);
    if (task.giver !== npcId) return reject(QUESTS_ERRORS.wrong_npc);
    if (log.active.has(questId)) return reject(QUESTS_ERRORS.already_active);
    if (isContract ? who.doneToday.has(questId) : log.done.has(questId)) {
      return reject(QUESTS_ERRORS.already_done);
    }
    if (who.level < task.minLevel) return reject(QUESTS_ERRORS.level_too_low);
    const { board, quest } = task;
    if (board && who.level > board.max_level) return reject(QUESTS_ERRORS.level_too_high);
    if (quest?.classes && !quest.classes.some((id) => id === who.classId)) {
      return reject(QUESTS_ERRORS.wrong_class);
    }
    if (quest && !requirementsMet(quest, who)) return reject(QUESTS_ERRORS.requires);
    if (board) {
      if (!contractsOfDay(board, who.day).some((contract) => contract.id === questId)) {
        return reject(QUESTS_ERRORS.not_today);
      }
      if (who.acceptedToday >= quests.rules.daily.max_per_day) {
        return reject(QUESTS_ERRORS.daily_limit);
      }
    }
    if (log.active.size >= quests.rules.max_active) return reject(QUESTS_ERRORS.log_full);

    const period = isContract ? who.day : '';
    writeProgress(world, entity, questId, { stage: 0, counts: {}, points: {}, period });
    bus.emit('quests.accepted', { entity, questId, period });
    if (quest?.teaches !== undefined) learnWaystone(ctx, entity, quest.teaches);
    settle(ctx, entity, questId);
    return OK;
  },
};

/** Only books the hand-in; `quests.process` runs it (`PendingTurnIn`). */
export const turnInCommand: CommandHandler<QuestTurnInPayload> = {
  type: QUESTS_COMMANDS.turnIn,
  handle(command, ctx) {
    const { world, content, clock } = ctx;
    const entity = questerOf(ctx, command.actor);
    const parsed = TurnInSchema.safeParse(command.payload);
    if (entity === null || !parsed.success) return reject(QUESTS_ERRORS.invalid);
    const { npcId, questId, choice } = parsed.data;
    const { quests } = content;
    const log = openLogOf(world, entity);
    if (!quests || !log) return reject(QUESTS_ERRORS.unavailable);
    const task = taskOf(content, questId);
    if (!task) return reject(QUESTS_ERRORS.unknown_quest);
    if (world.has(entity, Dead)) return reject(QUESTS_ERRORS.dead);
    if (npcSessionOf(world, entity)?.npcId !== npcId) return reject(QUESTS_ERRORS.no_session);
    if (task.turnIn !== npcId) return reject(QUESTS_ERRORS.wrong_npc);
    const progress = log.active.get(questId);
    if (!progress) return reject(QUESTS_ERRORS.not_active);
    if (!isReady(task, progress, bagCountOf(world, entity))) {
      return reject(QUESTS_ERRORS.not_ready);
    }
    const { classId } = world.require(entity, Player);
    const pieces = rewardChoice(task.rewards, classId, content.items);
    if (choice === undefined && pieces.length > 1) return reject(QUESTS_ERRORS.choice_required);
    if (choice !== undefined && !pieces.includes(choice)) {
      return reject(QUESTS_ERRORS.choice_invalid);
    }
    if (world.has(entity, PendingTurnIn)) return reject(QUESTS_ERRORS.busy);
    world.add(entity, PendingTurnIn, {
      questId,
      choice: choice ?? pieces[0] ?? null,
      deadlineMs: clock.nowMs + quests.rules.turn_in_wait_s * 1000,
      mutationId: null,
      retried: false,
    });
    return OK;
  },
};

export const abandonCommand: CommandHandler<QuestAbandonPayload> = {
  type: QUESTS_COMMANDS.abandon,
  handle(command, ctx) {
    const { world, bus } = ctx;
    const entity = questerOf(ctx, command.actor);
    const parsed = AbandonSchema.safeParse(command.payload);
    if (entity === null || !parsed.success) return reject(QUESTS_ERRORS.invalid);
    const { questId } = parsed.data;
    const log = openLogOf(world, entity);
    if (!log) return reject(QUESTS_ERRORS.unavailable);
    const progress = log.active.get(questId);
    if (!progress) return reject(QUESTS_ERRORS.not_active);
    if (world.get(entity, PendingTurnIn)?.questId === questId) return reject(QUESTS_ERRORS.busy);
    removeActive(world, entity, questId);
    bus.emit('quests.abandoned', { entity, questId, period: progress.period });
    dropUnneededUse(ctx, entity);
    return OK;
  },
};

/** Starts the channel at the nearest free point in reach and stops what the character was doing. */
export const useCommand: CommandHandler<QuestUsePayload> = {
  type: QUESTS_COMMANDS.use,
  handle(command, ctx) {
    const { world, content, clock, bus } = ctx;
    const entity = questerOf(ctx, command.actor);
    const parsed = UseSchema.safeParse(command.payload);
    if (entity === null || !parsed.success) return reject(QUESTS_ERRORS.invalid);
    const { objectId } = parsed.data;
    const { quests } = content;
    // R2.3: an object of an event asks for no quest, so a log that is still closed does not matter.
    const ofEvent = isEventObject(ctx, objectId);
    // P1: nor does the find of the day; that one waits for the stored discoveries.
    const ofFind = objectId === FIND_OBJECT_ID;
    // P3: nor a lamp, which anybody may light at any level.
    const ofLamp = isLamp(ctx, objectId);
    // HN: nor a rope, which is there only in a fight of one's own.
    const ofRope = isRope(ctx, objectId);
    const known = ofFind
      ? areFindsKnown(ctx, entity)
      : ofEvent || ofLamp || ofRope || openLogOf(world, entity);
    if (!(quests || ofRope) || !known) {
      return reject(QUESTS_ERRORS.unavailable);
    }
    if (world.has(entity, Dead)) return reject(QUESTS_ERRORS.dead);
    if (isSitting(world, entity)) return reject(QUESTS_ERRORS.sitting);
    if (!ofRope && isInCombat(ctx, entity)) return reject(QUESTS_ERRORS.in_combat);
    if (world.has(entity, QuestUse) || isTravelling(world, entity) || castingOf(world, entity)) {
      return reject(QUESTS_ERRORS.busy);
    }
    const use = ofFind
      ? findToUse(ctx, entity)
      : ofEvent
        ? eventObjectFor(ctx, entity, objectId)
        : ofLamp
          ? lampToUse(ctx, entity, objectId)
          : ofRope
            ? ropeToPull(ctx, entity, objectId)
            : pointToUse(ctx, entity, objectId);
    if (use === null) return reject(QUESTS_ERRORS.not_needed);
    if (typeof use === 'string') return reject(use);
    const { point, useMs } = use;

    if (ofRope) beginPull(ctx, entity, parsed.data.seq ?? 0);
    // A walk to a drop or a person ends silently, like behind any other own intent.
    for (const walk of [LootApproach, LootDeferred, NpcApproach]) world.remove(entity, walk);
    stopAutoAttack(ctx, entity, 'command');
    stopMoving(ctx, entity, 'halted');
    stopSteering(ctx, entity, 'superseded');
    // After the stops, so their events never end the new channel.
    const castMs = useMs;
    const startedMs = clock.nowMs;
    const endsMs = startedMs + castMs;
    world.add(entity, QuestUse, { objectId, point, startedMs, endsMs });
    bus.emit('quests.use_started', { entity, objectId, castMs, endsAtMs: endsMs });
    return OK;
  },
};

export const restoreCommand: CommandHandler<QuestRestorePayload> = {
  type: QUESTS_COMMANDS.restore,
  handle(command, ctx) {
    const { world, content } = ctx;
    if (command.actor !== null) return FORBIDDEN;
    const parsed = RestoreSchema.safeParse(command.payload);
    if (!parsed.success) return reject(QUESTS_ERRORS.invalid);
    const { entity, unknown, unpaid, ...stored } = parsed.data;
    const log = world.exists(entity) ? world.get(entity, QuestLog) : undefined;
    if (!log) return reject(content.quests ? QUESTS_ERRORS.invalid : QUESTS_ERRORS.unavailable);
    if (unknown) {
      writeLog(world, entity, { unknown: true });
      dropUnneededUse(ctx, entity);
      return OK;
    }
    writeLog(world, entity, restoredLog(content, stored, log.paid));
    for (const row of unpaid) {
      // A removed quest still owes its XP; only a known one is announced.
      if (payXp(ctx, entity, row) && taskOf(content, row.questId)) {
        announceCompletion(ctx, entity, row);
      }
    }
    settleAll(ctx, entity);
    dropUnneededUse(ctx, entity);
    return OK;
  },
};

export const dayChangedCommand: CommandHandler<QuestDayChangedPayload> = {
  type: QUESTS_COMMANDS.dayChanged,
  handle(command, ctx) {
    const { world } = ctx;
    if (command.actor !== null) return FORBIDDEN;
    const parsed = DaySchema.safeParse(command.payload);
    if (!parsed.success) return reject(QUESTS_ERRORS.invalid);
    questsStateOf(world).day = parsed.data.day;
    for (const entity of world.query(QuestLog)) writeLog(world, entity, {});
    return OK;
  },
};

export const cancelUseCommand: CommandHandler<QuestCancelUsePayload> = {
  type: QUESTS_COMMANDS.cancelUse,
  handle(command, ctx) {
    if (command.actor !== null) return FORBIDDEN;
    const parsed = CancelUseSchema.safeParse(command.payload);
    if (!parsed.success) return reject(QUESTS_ERRORS.invalid);
    interruptUse(ctx, parsed.data.entity, 'cancelled');
    return OK;
  },
};

export const questCommands: CommandHandler[] = [
  acceptCommand,
  turnInCommand,
  abandonCommand,
  useCommand,
  restoreCommand,
  dayChangedCommand,
  cancelUseCommand,
] as CommandHandler[];
