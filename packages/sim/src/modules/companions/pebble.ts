/**
 * The one pebble: an ordinary creature that is at a friend in trouble stops for a moment. No blow, no credit, no hand in the kill, and
 * nobody gains by it: it is no stagger, so it opens no finisher and costs nobody the stagger of an own interruption (ADR 0100). */
import type { EntityId, SimContext } from '../../core';
import { AutoAttack, delaySwing } from '../combat';
import { applyEffect, isStopped, StaggerGuard } from '../effects';
import { isEventMob } from '../events';
import { hasLineOfSight } from '../movement';
import { Private } from '../presence';
import { castingOf } from '../skills';
import { InZone, navGridFor, Position } from '../spatial';
import { isStrongMob, Mob, mobTemplateOf } from '../spawn';
import { Health, isAlive } from '../vitals';
import { metresBetween } from './follow';
import { busyHand } from './food';
import { tell, type CompanionsState, type Walk } from './state';
import { PEBBLE_SKILL_ID } from './types';

/** Whom he may throw at now. A stop does not end a cast, so he waits until it is over. */
function isAimedAt(ctx: SimContext, mob: EntityId, friend: EntityId): boolean {
  const { world, clock, content } = ctx;
  if (world.get(mob, AutoAttack)?.target !== friend || !isAlive(world, mob)) return false;
  if (world.has(mob, Private) || isEventMob(world, mob)) return false;
  const template = mobTemplateOf(world, content, mob);
  if (!template || isStrongMob(template)) return false;
  // Whoever was staggered a moment ago has had his rest: two stops in a row would hold him too long.
  const restsUntilMs = world.get(mob, StaggerGuard)?.untilMs ?? 0;
  return clock.nowMs >= restsUntilMs && !isStopped(world, mob) && castingOf(world, mob) === null;
}

export function throwPebble(
  ctx: SimContext,
  state: CompanionsState,
  walk: Walk,
  entity: EntityId,
): void {
  const { world, bus, clock, content } = ctx;
  const { below_hp, every_s, range_m, stagger_s } = state.rules.pebble;
  const { friend, characterId } = walk;
  const health = world.get(friend, Health);
  if (!health || !isAlive(world, friend) || health.hp >= health.maxHp * below_hp) return;
  if (clock.nowMs < (state.pebbleAtMs.get(characterId) ?? 0) || clock.nowMs < walk.handAtMs) return;
  const own = world.require(entity, Position);
  const grid = navGridFor(content, world.require(entity, InZone).zoneId);
  const metresTo = (mob: EntityId) => metresBetween(own, world.require(mob, Position));
  const [target] = world
    .query(AutoAttack, Mob, Position)
    .filter(
      (mob) =>
        isAimedAt(ctx, mob, friend) &&
        metresTo(mob) <= range_m &&
        hasLineOfSight(grid, own, world.require(mob, Position)),
    )
    .sort((a, b) => metresTo(a) - metresTo(b) || a - b);
  if (target === undefined) return;
  const durationMs = Math.round(stagger_s * 1000);
  const isHeld = applyEffect(ctx, target, {
    skillId: PEBBLE_SKILL_ID,
    index: 0,
    kind: 'debuff',
    source: null,
    durationMs,
    modifiers: [],
    root: false,
    halts: true,
    untold: true,
    perTick: 0,
    ticks: 0,
    intervalMs: 0,
  });
  if (!isHeld) return;
  delaySwing(ctx, target, clock.nowMs + durationMs);
  state.pebbleAtMs.set(characterId, clock.nowMs + every_s * 1000);
  busyHand(walk, clock.nowMs);
  bus.emit('companions.pebble', { owner: friend, entity, target });
  tell(ctx, walk);
}
