/**
 * Reward plan and exactly-once delivery (docs/milestones/M5.1.md §6.1.5–§6.1.6): XP/SP through
 * `progression.grantXp`, currency and the rolled item as ONE inventory mutation with reason
 * `event_reward` and `eventReward {runId, eventId}` (the server derives the DB claim key from it,
 * so a second commit of the same reward fails with `already_claimed`). Never writes an inventory
 * directly.
 */
import { eventRewardFor, type EventRewardWho } from '@ronnage/shared';
import { createRng, type EntityId, type SimContext } from '../../core';
import type { CommitFailure, InventoryMutation } from '../inventory';
import { inventoryOf, isInventoryBusy, planGrant, requestMutation } from '../inventory';
import { findPlayerEntity, Player } from '../presence';
import { grantXp, Level } from '../progression';
import {
  eligibilityThreshold,
  eventsStateOf,
  flooredPoints,
  rewardKey,
  totalPoints,
  type Delivery,
  type EventsState,
  type Run,
} from './state';
import {
  EVENT_REWARD_SEED_STREAM,
  eventStreamSeed,
  REWARD_MAX_ATTEMPTS,
  REWARD_CONFLICT_WAIT_MS,
  REWARD_RETRY_WAIT_MS,
  REWARD_SALT,
  type EventRewardPlan,
} from './types';

/** M4.16: level and class that decide the reward of a player entity. */
export function rewardWhoOf(ctx: SimContext, entity: EntityId): EventRewardWho {
  return {
    level: ctx.world.get(entity, Level)?.level ?? 1,
    classId: ctx.world.get(entity, Player)?.classId ?? '',
  };
}

/**
 * The rewards of an ended run (§6.1.5; R2.3: a lost step pays the part `share` of everything, also of the chance of an
 * item): every character with floored points ≥
 * `eligibilityThreshold`, characterId ascending. M4.16: XP, SP, gold and the items to draw follow the
 * character (`eventRewardFor`): its level now, or the one of its last points when it is away. One item
 * roll each from the run's reward stream (`rng.chance` drawn for every eligible character, even
 * without items). The stream
 * is keyed by the host when it injects `keyedSeeds` (the server), else seeded from the sim seed.
 */
export function planRewards(ctx: SimContext, run: Run, share = 1): EventRewardPlan[] {
  const { reward } = run.plan;
  const total = totalPoints(run);
  const threshold = eligibilityThreshold(run, total);
  const rng = createRng(eventStreamSeed(ctx, EVENT_REWARD_SEED_STREAM, run.runId, REWARD_SALT));
  const rules = {
    xpToNext: ctx.content.balance.progression.xp_to_next,
    items: ctx.content.items,
  };
  const plans: EventRewardPlan[] = [];
  const characters = [...run.points.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  for (const characterId of characters) {
    const points = flooredPoints(run.points.get(characterId) ?? 0);
    if (points <= 0 || points < threshold) continue;
    const hit = rng.chance(reward.item_chance * share);
    const entity = findPlayerEntity(ctx.world, characterId);
    const who = entity === undefined ? run.who.get(characterId) : rewardWhoOf(ctx, entity);
    const pays = eventRewardFor(reward, who ?? { level: 1, classId: '' }, rules);
    const picked =
      hit && pays.items.length > 0
        ? pays.items[rng.weightedIndex(pays.items.map((item) => item.weight))]
        : null;
    plans.push({
      runId: run.runId,
      eventId: run.eventId,
      characterId,
      xp: Math.round(pays.xp * share),
      sp: Math.round(pays.sp * share),
      currency: Math.round(pays.currency * share),
      items: picked ? [{ itemId: picked.item, qty: picked.qty }] : [],
      ...(share < 1 && { partial: true as const }),
    });
  }
  const state = eventsStateOf(ctx.world);
  const now = ctx.clock.nowMs;
  const holdMs = reward.hold_s * 1000;
  for (const plan of plans) {
    const delivery: Delivery = {
      plan,
      plannedAtMs: now,
      holdMs,
      attempts: 0,
      itemsForfeited: false,
      retry: null,
    };
    if (findPlayerEntity(ctx.world, plan.characterId) !== undefined) {
      state.deliveries.push(delivery);
    } else {
      hold(ctx, state, delivery, now + holdMs);
    }
  }
  return plans;
}

/** Keeps the reward of an absent character until `expiresAtMs` (a hold of 0 s forfeits it at once). */
export function hold(
  ctx: SimContext,
  state: EventsState,
  delivery: Delivery,
  expiresAtMs: number,
): void {
  if (expiresAtMs <= ctx.clock.nowMs) {
    forfeit(ctx, delivery);
    return;
  }
  state.held.set(rewardKey(delivery.plan), { delivery, expiresAtMs });
}

function forfeit(ctx: SimContext, delivery: Delivery): void {
  const { plan } = delivery;
  ctx.bus.emit('events.reward_forfeited', {
    runId: plan.runId,
    eventId: plan.eventId,
    characterId: plan.characterId,
  });
}

/**
 * Marks the reward delivered (its inventory part is done) and, when the character has an entity,
 * grants the XP/SP and emits `events.reward_delivered`. Without an entity (a commit or a final
 * failure landing after the despawn) the XP/SP waits in `awaitingXp` for the next join (until
 * `reward.hold_s`), so the reported XP is always what was granted (§6.1.6).
 */
function complete(
  ctx: SimContext,
  delivery: Delivery,
  entity: EntityId | undefined,
  outcome: { currency: number; items: Array<{ itemId: string; qty: number }> },
  inventoryFailed: boolean,
): void {
  const state = eventsStateOf(ctx.world);
  const { plan } = delivery;
  const key = rewardKey(plan);
  if (state.delivered.has(key)) return;
  state.delivered.add(key);
  if (entity === undefined) {
    state.awaitingXp.set(key, {
      delivery,
      outcome,
      inventoryFailed,
      expiresAtMs: ctx.clock.nowMs + delivery.holdMs,
    });
    return;
  }
  grantXp(ctx, entity, plan.xp, plan.sp, null);
  emitDelivered(ctx, delivery, entity, outcome, inventoryFailed, false);
}

function emitDelivered(
  ctx: SimContext,
  delivery: Delivery,
  entity: EntityId | undefined,
  outcome: { currency: number; items: Array<{ itemId: string; qty: number }> },
  inventoryFailed: boolean,
  xpForfeited: boolean,
): void {
  const { plan } = delivery;
  ctx.bus.emit('events.reward_delivered', {
    runId: plan.runId,
    eventId: plan.eventId,
    characterId: plan.characterId,
    entity: entity ?? 0,
    xp: xpForfeited ? 0 : plan.xp,
    sp: xpForfeited ? 0 : plan.sp,
    currency: outcome.currency,
    items: outcome.items.map((item) => ({ ...item })),
    itemsForfeited: delivery.itemsForfeited,
    inventoryFailed,
    xpForfeited,
    ...(plan.partial && { partial: plan.partial }),
  });
}

/**
 * `events.run` step 7: XP/SP of rewards whose inventory part finished while the character was
 * away; granted once the character has an entity again, reported forfeited after `hold_s`.
 */
function processAwaitingXp(ctx: SimContext, state: EventsState): void {
  if (state.awaitingXp.size === 0) return;
  const now = ctx.clock.nowMs;
  for (const [key, awaiting] of [...state.awaitingXp]) {
    const { delivery, outcome, inventoryFailed } = awaiting;
    const entity = findPlayerEntity(ctx.world, delivery.plan.characterId);
    if (entity !== undefined) {
      state.awaitingXp.delete(key);
      grantXp(ctx, entity, delivery.plan.xp, delivery.plan.sp, null);
      emitDelivered(ctx, delivery, entity, outcome, inventoryFailed, false);
    } else if (now >= awaiting.expiresAtMs) {
      state.awaitingXp.delete(key);
      emitDelivered(ctx, delivery, undefined, outcome, inventoryFailed, true);
    }
  }
}

/**
 * True while a failed reward transaction must not be retried yet (§6.1.6 step 7): in the step that
 * reported the failure, while a mutation of the character is pending (the server's reload would be
 * refused as `busy`), and while the view is the one the failed attempt saw (same entity, same
 * revision) and the fallback wait has not passed: `REWARD_CONFLICT_WAIT_MS` after a `conflict`
 * (the server reloads the view, however slow the load), else `REWARD_RETRY_WAIT_MS`. A retry
 * against the unchanged stale view would only fail again.
 */
function retryBlocked(ctx: SimContext, delivery: Delivery, entity: EntityId): boolean {
  const gate = delivery.retry;
  if (gate === null) return false;
  const now = ctx.clock.nowMs;
  if (now <= gate.failedAtMs) return true;
  if (isInventoryBusy(ctx.world, entity)) return true;
  const revision = inventoryOf(ctx.world, entity)?.revision;
  const viewChanged = entity !== gate.entity || revision !== gate.revision;
  const waitMs = gate.conflict ? REWARD_CONFLICT_WAIT_MS : REWARD_RETRY_WAIT_MS;
  return !viewChanged && now < gate.failedAtMs + waitMs;
}

/**
 * Tries one queued reward (§6.1.6 steps 1–5); returns true when it left the queue (delivered,
 * held, in flight), false when it must wait (`busy`, or a retry whose gate is still closed).
 */
function attempt(ctx: SimContext, state: EventsState, delivery: Delivery): boolean {
  const { world, content } = ctx;
  const { plan } = delivery;
  const key = rewardKey(plan);
  if (state.delivered.has(key)) return true;
  const entity = findPlayerEntity(world, plan.characterId);
  if (entity === undefined) {
    hold(ctx, state, delivery, delivery.plannedAtMs + delivery.holdMs);
    return true;
  }
  if (retryBlocked(ctx, delivery, entity)) return false;
  delivery.retry = null;
  const currencyId = content.balance.currency.id;
  const items = delivery.itemsForfeited ? [] : plan.items;
  if (plan.currency === 0 && items.length === 0) {
    complete(ctx, delivery, entity, { currency: 0, items: [] }, false);
    return true;
  }
  const grants = (withItems: boolean) => [
    ...(plan.currency > 0 ? [{ itemId: currencyId, qty: plan.currency }] : []),
    ...(withItems ? items : []),
  ];
  let gained = grants(true);
  let ops = planGrant(ctx, entity, gained);
  if (ops === null && items.length > 0) {
    // The bag is full: the rolled item is forfeited, the currency still comes.
    delivery.itemsForfeited = true;
    if (plan.currency === 0) {
      complete(ctx, delivery, entity, { currency: 0, items: [] }, false);
      return true;
    }
    gained = grants(false);
    ops = planGrant(ctx, entity, gained);
  }
  if (ops === null) {
    // Currency alone does not fit (overflow) or no inventory: XP only.
    complete(ctx, delivery, entity, { currency: 0, items: [] }, true);
    return true;
  }
  const result = requestMutation(ctx, entity, {
    reason: 'event_reward',
    ops,
    gained,
    sourceRef: `event:${plan.eventId}#${plan.runId}`,
    eventReward: { runId: plan.runId, eventId: plan.eventId },
  });
  if (!result.ok) {
    if (result.reason === 'busy') return false;
    complete(ctx, delivery, entity, { currency: 0, items: [] }, true);
    return true;
  }
  state.inFlight.set(result.mutationId, delivery);
  return true;
}

/** `events.run` step 7: queued deliveries in order (busy ones stay), held expiry, awaiting XP. */
export function processDeliveries(ctx: SimContext): void {
  const state = eventsStateOf(ctx.world);
  if (state.deliveries.length > 0) {
    const queue = state.deliveries;
    state.deliveries = [];
    const waiting: Delivery[] = [];
    for (const delivery of queue) {
      if (!attempt(ctx, state, delivery)) waiting.push(delivery);
    }
    // Deliveries added during this pass (none today) stay behind the waiting ones.
    state.deliveries = [...waiting, ...state.deliveries];
  }
  const now = ctx.clock.nowMs;
  for (const [key, held] of [...state.held]) {
    if (now < held.expiresAtMs) continue;
    state.held.delete(key);
    if (!state.delivered.has(key)) forfeit(ctx, held.delivery);
  }
  processAwaitingXp(ctx, state);
}

/** `presence.player_entered`: the character's held rewards go back to the queue. */
export function releaseHeld(ctx: SimContext, characterId: string): void {
  const state = eventsStateOf(ctx.world);
  for (const [key, held] of [...state.held]) {
    if (held.delivery.plan.characterId !== characterId) continue;
    state.held.delete(key);
    state.deliveries.push(held.delivery);
  }
}

/** `presence.player_left`: the character's queued (not in-flight) rewards are held for `hold_s`. */
export function holdQueued(ctx: SimContext, characterId: string): void {
  const state = eventsStateOf(ctx.world);
  const now = ctx.clock.nowMs;
  const keep: Delivery[] = [];
  for (const delivery of state.deliveries) {
    if (delivery.plan.characterId !== characterId) {
      keep.push(delivery);
      continue;
    }
    hold(ctx, state, delivery, now + delivery.holdMs);
  }
  state.deliveries = keep;
}

/** Completes an in-flight reward whose mutation the DB has (committed now or claimed before). */
function deliverCommitted(ctx: SimContext, delivery: Delivery, mutation: InventoryMutation): void {
  const entity = findPlayerEntity(ctx.world, delivery.plan.characterId);
  const currencyId = ctx.content.balance.currency.id;
  const gained = mutation.gained ?? [];
  const currency = gained.filter((g) => g.itemId === currencyId).reduce((sum, g) => sum + g.qty, 0);
  const items = gained.filter((g) => g.itemId !== currencyId);
  complete(ctx, delivery, entity, { currency, items }, false);
}

/** `inventory.committed` of a reward mutation (§6.1.6 step 6): the DB has it → delivered. */
export function rewardCommitted(ctx: SimContext, mutation: InventoryMutation): void {
  const state = eventsStateOf(ctx.world);
  const delivery = state.inFlight.get(mutation.mutationId);
  if (!delivery) return;
  state.inFlight.delete(mutation.mutationId);
  deliverCommitted(ctx, delivery, mutation);
}

/**
 * `inventory.mutation_failed` of a reward mutation (§6.1.6 step 7). A retryable failure goes back
 * to the queue behind a retry gate (`Delivery.retry`, see `retryBlocked`), never straight into a
 * new request in the same step: after a `conflict` the server reloads the view, and a request
 * against the stale revision would keep the character busy, so the reload would be refused and
 * every retry would fail again. Exactly once stays with the DB claim key: a retry of a reward the
 * DB already committed (lost answer) ends `already_claimed` → delivered. `invalid_state` is not
 * retried (the same ops would be refused again): the reward ends XP-only right away.
 */
export function rewardFailed(
  ctx: SimContext,
  mutation: InventoryMutation,
  reason: CommitFailure,
): void {
  const state = eventsStateOf(ctx.world);
  const delivery = state.inFlight.get(mutation.mutationId);
  if (!delivery) return;
  state.inFlight.delete(mutation.mutationId);
  if (reason === 'already_claimed') {
    // The DB committed this reward before (e.g. a retry after a lost answer): delivered.
    deliverCommitted(ctx, delivery, mutation);
    return;
  }
  delivery.attempts += 1;
  if (reason !== 'invalid_state' && delivery.attempts < REWARD_MAX_ATTEMPTS) {
    delivery.retry = {
      entity: mutation.entity,
      revision: mutation.expectedRevision,
      failedAtMs: ctx.clock.nowMs,
      conflict: reason === 'conflict',
    };
    state.deliveries.push(delivery);
    return;
  }
  const entity = findPlayerEntity(ctx.world, delivery.plan.characterId);
  complete(ctx, delivery, entity, { currency: 0, items: [] }, true);
}

/**
 * Every planned reward not delivered yet (queued, in flight, held, or whose XP/SP still waits for
 * the character), characterId ascending.
 */
export function pendingPlans(ctx: Pick<SimContext, 'world'>): EventRewardPlan[] {
  const state = eventsStateOf(ctx.world);
  const plans = [
    ...[
      ...state.deliveries.map((d) => d.plan),
      ...[...state.inFlight.values()].map((d) => d.plan),
      ...[...state.held.values()].map((h) => h.delivery.plan),
    ].filter((plan) => !state.delivered.has(rewardKey(plan))),
    ...[...state.awaitingXp.values()].map((a) => a.delivery.plan),
  ];
  return plans.sort((a, b) =>
    a.characterId < b.characterId ? -1 : a.characterId > b.characterId ? 1 : a.runId - b.runId,
  );
}
