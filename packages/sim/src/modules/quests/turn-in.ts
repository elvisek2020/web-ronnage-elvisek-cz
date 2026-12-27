/**
 * The hand-in (docs/milestones/M6.1.md §6 "Turn-in", §7.2, §7.3): one inventory transaction that takes
 * the goods, gives the reward and stores the completion. What is finished decides the DB alone:
 * `inventory.committed` completes the quest here whatever the sim's own view was.
 */
import { isContractId, type QuestObjective } from '@ronnage/content-schema';
import { followUpOf, isReady, type QuestTask } from '@ronnage/shared';
import type { EntityId, SimContext } from '../../core';
import {
  isInventoryBusy,
  planExchange,
  requestMutation,
  type CommitFailure,
  type InventoryMutation,
  type ItemAmount,
} from '../inventory';
import { endTalkWithNobody } from '../npc';
import { Player } from '../presence';
import { grantXp } from '../progression';
import { Dead } from '../vitals';
import { questWhoOf } from './api';
import { PendingTurnIn, QuestLog } from './components';
import { openLogOf, removeActive, writeLog } from './log';
import { taskOf } from './state';
import { questKeyOf, type QuestTurnInFailure } from './types';
import { dropUnneededUse } from './use';

type DeliverObjective = Extract<QuestObjective, { kind: 'deliver' }>;

const deliveriesOf = (task: QuestTask): DeliverObjective[] =>
  (task.stages.at(-1) ?? []).filter(
    (objective): objective is DeliverObjective => objective.kind === 'deliver',
  );

function fail(
  ctx: SimContext,
  entity: EntityId,
  questId: string,
  reason: QuestTurnInFailure,
  slotsNeeded?: number,
): void {
  ctx.world.remove(entity, PendingTurnIn);
  ctx.bus.emit('quests.turn_in_failed', {
    entity,
    questId,
    reason,
    ...(slotsNeeded === undefined ? {} : { slotsNeeded }),
  });
}

/** One tick of a hand-in that has no transaction yet. */
export function processTurnIn(ctx: SimContext, entity: EntityId): void {
  const { world, content, clock } = ctx;
  const pending = world.require(entity, PendingTurnIn);
  // Requested: only its outcome counts, however long the DB takes.
  if (pending.mutationId !== null) return;
  const { questId, choice } = pending;
  if (world.has(entity, Dead)) return fail(ctx, entity, questId, 'dead');
  const log = openLogOf(world, entity);
  if (!log || pending.awaitsReload === true || isInventoryBusy(world, entity)) {
    if (clock.nowMs >= pending.deadlineMs) {
      fail(ctx, entity, questId, pending.awaitsReload === true ? 'failed' : 'busy');
    }
    return;
  }
  const task = taskOf(content, questId);
  const progress = log.active.get(questId);
  // Goods that are gone are their own reason (`missing_items`), so they count as present here.
  if (!task || !progress || !isReady(task, progress, () => Number.MAX_SAFE_INTEGER)) {
    return fail(ctx, entity, questId, 'not_ready');
  }

  const { rewards } = task;
  const take = deliveriesOf(task).map(({ item, count }) => ({ itemId: item, qty: count }));
  const give: ItemAmount[] = [
    ...(rewards.currency > 0
      ? [{ itemId: content.balance.currency.id, qty: rewards.currency }]
      : []),
    ...(rewards.items ?? []).map(({ item, qty }) => ({ itemId: item, qty })),
    ...(choice === null ? [] : [{ itemId: choice, qty: 1 }]),
  ];
  const plan = planExchange(ctx, entity, take, give);
  if (!plan.ok) {
    if (plan.reason === 'bag_full') {
      return fail(ctx, entity, questId, 'bag_full', plan.slotsNeeded);
    }
    return fail(ctx, entity, questId, plan.reason === 'invalid' ? 'failed' : 'missing_items');
  }
  const { period } = progress;
  const requested = requestMutation(ctx, entity, {
    reason: 'quest_reward',
    ops: plan.ops,
    gained: give,
    sourceRef: period === '' ? `quest:${questId}` : `quest:${questId}:${period}`,
    quest: { questId, period, xp: rewards.xp, sp: rewards.sp },
  });
  if (!requested.ok) return fail(ctx, entity, questId, 'failed');
  world.add(entity, PendingTurnIn, { ...pending, mutationId: requested.mutationId });
}

/** What finishing a quest opened for the character as it is now. */
function nextOf(ctx: SimContext, entity: EntityId, questId: string): string | null {
  const who = questWhoOf(ctx.world, entity);
  const { quests } = ctx.content;
  return (who && quests && followUpOf(quests, questId, who)?.id) ?? null;
}

/** The XP and SP of one completion, exactly once per entity (`QuestLog.paid`); false = had it. */
export function payXp(
  ctx: SimContext,
  entity: EntityId,
  completion: { questId: string; period: string; xp: number; sp: number },
): boolean {
  const { world, bus } = ctx;
  const { questId, period, xp, sp } = completion;
  const key = questKeyOf(questId, period);
  const { paid } = world.require(entity, QuestLog);
  if (paid.has(key)) return false;
  writeLog(world, entity, { paid: new Set(paid).add(key) });
  grantXp(ctx, entity, xp, sp, null);
  const characterId = world.require(entity, Player).characterId;
  bus.emit('quests.xp_granted', { entity, characterId, questId, period, xp, sp });
  return true;
}

/** `quests.completed`; without `reward` the goods came with an earlier transaction (restore). */
export function announceCompletion(
  ctx: SimContext,
  entity: EntityId,
  completion: { questId: string; period: string; xp: number; sp: number },
  reward?: { currency: number; items: ItemAmount[] },
): void {
  const { questId, period, xp, sp } = completion;
  ctx.bus.emit('quests.completed', {
    entity,
    characterId: ctx.world.require(entity, Player).characterId,
    questId,
    period,
    xp,
    sp,
    currency: reward?.currency ?? 0,
    items: (reward?.items ?? []).map((item) => ({ ...item })),
    next: nextOf(ctx, entity, questId),
  });
}

/**
 * `inventory.committed` of a hand-in. An entity that left meanwhile gets nothing here: its done row is
 * unpaid and the next `quests.restore` pays it.
 */
export function turnInCommitted(ctx: SimContext, mutation: InventoryMutation): void {
  const { world, content } = ctx;
  const { quest, entity } = mutation;
  if (!quest || !world.exists(entity) || !world.has(entity, QuestLog)) return;
  const { questId, period } = quest;
  if (world.get(entity, PendingTurnIn)?.mutationId === mutation.mutationId) {
    world.remove(entity, PendingTurnIn);
  }
  const log = world.require(entity, QuestLog);
  if (log.active.get(questId)?.period === period) removeActive(world, entity, questId);
  if (isContractId(questId)) {
    const last = log.doneToday.get(questId) ?? '';
    const doneToday = new Map(log.doneToday).set(questId, period > last ? period : last);
    writeLog(world, entity, { doneToday });
  } else {
    writeLog(world, entity, { done: new Set(log.done).add(questId) });
    endTalkWithNobody(ctx, entity); // P4
  }
  dropUnneededUse(ctx, entity);
  if (!payXp(ctx, entity, quest)) return;
  const currencyId = content.balance.currency.id;
  const gained = mutation.gained ?? [];
  announceCompletion(ctx, entity, quest, {
    currency: gained.reduce((sum, { itemId, qty }) => (itemId === currencyId ? sum + qty : sum), 0),
    items: gained.filter(({ itemId }) => itemId !== currencyId),
  });
}

/**
 * `inventory.mutation_failed` of a hand-in. A `conflict` waits for the fresh view and tries once more.
 * `already_claimed` means the DB has this completion, and after a `db_error` nobody knows whether it
 * has (the answer to a commit may have got lost; a new attempt could not find out, the goods may be
 * gone): both close the log until the room has read it again.
 */
export function turnInFailed(
  ctx: SimContext,
  mutation: InventoryMutation,
  reason: CommitFailure,
): void {
  const { world, bus, clock, content } = ctx;
  const { quest, entity } = mutation;
  const pending = quest && world.exists(entity) ? world.get(entity, PendingTurnIn) : undefined;
  if (!quest || pending?.mutationId !== mutation.mutationId) return;
  if (reason === 'conflict' && !pending.retried) {
    world.add(entity, PendingTurnIn, {
      ...pending,
      mutationId: null,
      retried: true,
      awaitsReload: true,
      deadlineMs: clock.nowMs + (content.quests?.rules.turn_in_wait_s ?? 0) * 1000,
    });
    return;
  }
  if (reason === 'already_claimed' || reason === 'db_error') {
    if (reason === 'db_error') fail(ctx, entity, quest.questId, 'failed');
    else world.remove(entity, PendingTurnIn);
    writeLog(world, entity, { unknown: true });
    dropUnneededUse(ctx, entity);
    bus.emit('quests.resync', { entity });
    return;
  }
  fail(ctx, entity, quest.questId, 'failed');
}

/** `inventory.reloaded`: a hand-in that lost a `conflict` may try again. */
export function turnInReloaded(ctx: SimContext, entity: EntityId): void {
  const pending = ctx.world.get(entity, PendingTurnIn);
  if (pending?.awaitsReload !== true) return;
  ctx.world.add(entity, PendingTurnIn, { ...pending, awaitsReload: false });
}
