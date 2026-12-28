/**
 * M7 public API of `effects` (docs/milestones/M7.md §6.2, ADR 0031 §13).
 */
import { composeModifiers, type StatFactors } from '@ronnage/shared';
import type { EntityId, SimContext, World } from '../../core';
import {
  endRoute,
  Immobile,
  setImmobile,
  setSpeedFactor,
  stopMoving,
  stopSteering,
} from '../movement';
import { Player } from '../presence';
import { Health, isAlive, setRegenFactor, setStatModifiers } from '../vitals';
import { ActiveEffects, StaggerGuard } from './components';
import { isSpent, withoutHolds } from './holds';
import {
  EFFECTS_MODULE_ID,
  type ActiveEffect,
  type EffectRemoveReason,
  type EffectSpec,
  type Hold,
} from './types';

/** Identity of an effect slot: one instance per skill effect per bearer. */
export function effectKey(skillId: string, index: number): string {
  return `${skillId}#${index}`;
}

/** Plain code-unit comparison (deterministic, unlike `localeCompare`). */
const compareKeys = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** List order of `ActiveEffects`: `appliedAtMs`, then `key`. */
function byAge(a: ActiveEffect, b: ActiveEffect): number {
  return a.appliedAtMs - b.appliedAtMs || compareKeys(a.key, b.key);
}

const isPeriodic = (kind: ActiveEffect['kind']): boolean => kind === 'dot' || kind === 'hot';

/** It takes the whole creature: a stagger, or the stop of a pebble (D2). */
const isStop = ({ stagger, halts }: ActiveEffect): boolean => stagger === true || halts === true;

/** @internal Writes the list (removes the component when empty). */
export function storeEffects(world: World, entity: EntityId, list: ActiveEffect[]): void {
  if (list.length === 0) world.remove(entity, ActiveEffects);
  else world.add(entity, ActiveEffects, { list });
}

/**
 * @internal Re-applies the composed factors of the entity's effects (M7.md §6.2): stat
 * modifiers (`vitals.setStatModifiers`), the root (`stopMoving` + `stopSteering('immobile')` +
 * `setImmobile(…, 'effects')`; lifted only when `Immobile.by === 'effects'`, so a death
 * `Immobile` of `vitals` is never lifted), the movement factor (`setSpeedFactor(…, 'effects')`,
 * after the root so a rooted entity has no path to re-time) and the regeneration factor
 * (`setRegenFactor(…, 'effects')`, entities with Health). Called only when the set changed.
 */
export function reapplyEffects(ctx: SimContext, entity: EntityId): void {
  const { world } = ctx;
  if (!world.exists(entity)) return;
  const list = effectsOf(world, entity);
  const factors = composeModifiers(list.flatMap((effect) => effect.modifiers));
  setStatModifiers(ctx, entity, {
    patk: factors.patk,
    pdef: factors.pdef,
    matk: factors.matk,
    mdef: factors.mdef,
    atkSpeed: factors.atkSpeed,
  });
  const rooted = list.some((effect) => effect.root || isStop(effect));
  const immobile = world.get(entity, Immobile);
  if (rooted && !immobile) {
    // M4.15: a web deals no damage, so nothing else would tell the player why a long walk ended.
    endRoute(ctx, entity, 'combat');
    stopMoving(ctx, entity, 'halted');
    stopSteering(ctx, entity, 'immobile');
    setImmobile(world, entity, true, EFFECTS_MODULE_ID);
  } else if (!rooted && immobile?.by === EFFECTS_MODULE_ID) {
    setImmobile(world, entity, false, EFFECTS_MODULE_ID);
  }
  setSpeedFactor(ctx, entity, factors.moveSpeed, EFFECTS_MODULE_ID);
  if (world.has(entity, Health)) setRegenFactor(ctx, entity, factors.regen, EFFECTS_MODULE_ID);
}

/** True for a spec `applyEffect` accepts (finite numbers, a tick interval for dot/hot). */
function validSpec(spec: EffectSpec): boolean {
  if (!(Number.isFinite(spec.durationMs) && spec.durationMs > 0)) return false;
  if (!isPeriodic(spec.kind)) return true;
  return (
    Number.isFinite(spec.intervalMs) &&
    spec.intervalMs > 0 &&
    Number.isInteger(spec.ticks) &&
    spec.ticks > 0 &&
    Number.isFinite(spec.perTick) &&
    spec.perTick >= 0
  );
}

/**
 * When a dot/hot put on now ticks first: one interval from now. A wound one player lays over the running wound of another does not
 * put its next tick off, or several players pressing in turn would do less than one, down to nothing. It is still one instance
 * with one tick per interval. One's own refresh, and the poison of creatures, start the interval anew.
 */
function firstTickMs(
  { world, clock }: SimContext,
  entity: EntityId,
  { source, kind, intervalMs }: EffectSpec,
  key: string,
): number {
  const fresh = clock.nowMs + intervalMs;
  const running = effectsOf(world, entity).find((effect) => effect.key === key);
  if (kind !== 'dot' || !running || running.ticksLeft <= 0) return fresh;
  const isPlayer = (who: EntityId | null): boolean => who !== null && world.has(who, Player);
  const isOfAnother = running.source !== source && isPlayer(source) && isPlayer(running.source);
  return isOfAnother ? Math.min(running.nextTickMs, fresh) : fresh;
}

/**
 * Puts (or refreshes) an effect on a living entity with Health (M7.md §6.2). Same key
 * (`effectKey(skillId, index)`) already present → it is replaced by the new numbers and times
 * (it becomes the newest entry; `effects.applied {refreshed: true}`), whoever the source is. A new
 * key at `balance.skills.max_effects_per_entity` first drops the oldest effects (`capacity`).
 * Then the composed modifiers and a root are re-applied. Dot/hot: first tick one `intervalMs`
 * after application, sooner only when a wound of another player was due sooner (`firstTickMs`). Returns false (no-op) for dead/unknown entities, a spec with
 * `durationMs <= 0` and a dot/hot without a positive interval and tick count. R2.1: also for a debuff of which an `immune`
 * effect of the bearer leaves nothing, and for a stagger too soon after the last one (unless it is `sure`, R3).
 */
export function applyEffect(ctx: SimContext, entity: EntityId, asked: EffectSpec): boolean {
  const { world, bus, clock, content } = ctx;
  if (!isAlive(world, entity) || !validSpec(asked)) return false;
  const now = clock.nowMs;
  const spec = withoutHolds(
    asked,
    effectsOf(world, entity).flatMap(({ immune }) => immune ?? []),
  );
  if (spec !== asked && isSpent(spec)) return false;
  if (spec.stagger === true) {
    const isResting = now < (world.get(entity, StaggerGuard)?.untilMs ?? 0);
    if (isResting && spec.sure !== true) return false;
    const guardMs = (content.balance.skills.stagger_immune_s ?? 0) * 1000;
    world.add(entity, StaggerGuard, { untilMs: now + spec.durationMs + guardMs });
  }
  const key = effectKey(spec.skillId, spec.index);
  const periodic = isPeriodic(spec.kind);
  const swallows = spec.swallows ?? effectsOf(world, entity).find((e) => e.key === key)?.swallows;
  const effect: ActiveEffect = {
    skillId: spec.skillId,
    index: spec.index,
    kind: spec.kind,
    source: spec.source,
    durationMs: spec.durationMs,
    modifiers: spec.modifiers.map((m) => ({ stat: m.stat, factor: m.factor })),
    root: spec.root,
    ...(spec.stagger ? { stagger: spec.stagger } : {}),
    ...(spec.halts ? { halts: spec.halts } : {}),
    ...(spec.sure ? { sure: spec.sure } : {}),
    ...(spec.tells ? { tells: spec.tells } : {}),
    ...(spec.untold ? { untold: spec.untold } : {}),
    ...(spec.passes ? { passes: spec.passes } : {}),
    ...(swallows ? { swallows } : {}),
    ...(spec.swift ? { swift: spec.swift } : {}),
    ...(spec.immune ? { immune: spec.immune } : {}),
    perTick: periodic ? spec.perTick : 0,
    ticks: periodic ? spec.ticks : 0,
    intervalMs: periodic ? spec.intervalMs : 0,
    key,
    appliedAtMs: now,
    expiresAtMs: now + spec.durationMs,
    nextTickMs: periodic ? firstTickMs(ctx, entity, spec, key) : Number.POSITIVE_INFINITY,
    ticksLeft: periodic ? spec.ticks : 0,
  };
  let list = [...effectsOf(world, entity)];
  const refreshed = list.some((e) => e.key === key);
  if (refreshed) {
    list = list.filter((e) => e.key !== key);
  } else {
    const cap = content.balance.skills.max_effects_per_entity;
    while (list.length >= cap && list.length > 0) {
      const oldest = list.shift() as ActiveEffect;
      storeEffects(world, entity, list);
      bus.emit('effects.removed', {
        entity,
        skillId: oldest.skillId,
        key: oldest.key,
        kind: oldest.kind,
        reason: 'capacity',
      });
    }
  }
  list.push(effect);
  list.sort(byAge);
  storeEffects(world, entity, list);
  bus.emit('effects.applied', {
    entity,
    source: spec.source,
    skillId: spec.skillId,
    key,
    kind: spec.kind,
    expiresAtMs: effect.expiresAtMs,
    refreshed,
  });
  reapplyEffects(ctx, entity);
  if (spec.stagger === true) tellDown(ctx, entity, 'staggered');
  return true;
}

/** @internal R3: tells of every effect that asked for it (`tells`) that its bearer is down, then never again of that one. */
export function tellDown(ctx: SimContext, entity: EntityId, how: 'died' | 'staggered'): void {
  const { world, bus } = ctx;
  const list = effectsOf(world, entity);
  const asking = list.filter(({ tells }) => tells === true);
  if (asking.length === 0) return;
  storeEffects(
    world,
    entity,
    list.map(({ tells: _, ...effect }) => effect),
  );
  for (const { source, skillId, index } of asking) {
    bus.emit('effects.bearer_down', { entity, source, skillId, index, how });
  }
}

/** @internal P6: tells of every effect with `passes` that its bearer died. */
export function tellFallen(ctx: SimContext, entity: EntityId): void {
  const passing = effectsOf(ctx.world, entity).filter(({ passes }) => passes === true);
  for (const { source, skillId, index } of passing) {
    ctx.bus.emit('effects.bearer_fell', { entity, source, skillId, index });
  }
}

/** P6: takes `swallows` off an effect that has done it; the rest of the effect stays as it is. False when it is not there. */
export function spendSwallow(world: World, entity: EntityId, key: string): boolean {
  const list = effectsOf(world, entity);
  if (!list.some((effect) => effect.key === key && effect.swallows)) return false;
  storeEffects(
    world,
    entity,
    list.map((effect) => {
      if (effect.key !== key) return effect;
      const { swallows: _, ...rest } = effect;
      return rest;
    }),
  );
  return true;
}

/**
 * P6: a buff or debuff lasts until `untilMs` instead; never shorter than it would anyway (false, nothing changes). When it was put on stays as it is,
 * so whoever renews it again can still count from there.
 */
export function renewEffect(
  { world, bus, clock }: SimContext,
  entity: EntityId,
  key: string,
  untilMs: number,
): boolean {
  const list = effectsOf(world, entity);
  const effect = list.find((one) => one.key === key);
  if (!effect || isPeriodic(effect.kind)) return false;
  if (effect.expiresAtMs <= clock.nowMs || untilMs <= effect.expiresAtMs) return false;
  storeEffects(
    world,
    entity,
    list.map((one) => (one === effect ? { ...one, expiresAtMs: untilMs } : one)),
  );
  const { source, skillId, kind } = effect;
  const told = { entity, source, skillId, key, kind, expiresAtMs: untilMs, refreshed: true };
  bus.emit('effects.applied', told);
  return true;
}

/** Removes one effect by key (emits `effects.removed`, re-applies modifiers). */
export function removeEffect(
  ctx: SimContext,
  entity: EntityId,
  key: string,
  reason: EffectRemoveReason,
): boolean {
  const { world, bus } = ctx;
  const list = effectsOf(world, entity);
  const effect = list.find((e) => e.key === key);
  if (!effect) return false;
  storeEffects(
    world,
    entity,
    list.filter((e) => e.key !== key),
  );
  bus.emit('effects.removed', {
    entity,
    skillId: effect.skillId,
    key: effect.key,
    kind: effect.kind,
    reason,
  });
  reapplyEffects(ctx, entity);
  return true;
}

/**
 * Removes every effect of the entity (one `effects.removed` each, in list order, then one
 * re-apply); returns how many.
 */
export function clearEffects(
  ctx: SimContext,
  entity: EntityId,
  reason: EffectRemoveReason,
): number {
  const { world, bus } = ctx;
  const list = effectsOf(world, entity);
  if (list.length === 0) return 0;
  world.remove(entity, ActiveEffects);
  for (const effect of list) {
    bus.emit('effects.removed', {
      entity,
      skillId: effect.skillId,
      key: effect.key,
      kind: effect.kind,
      reason,
    });
  }
  reapplyEffects(ctx, entity);
  return list.length;
}

/** Active effects of an entity (empty when none). */
export function effectsOf(world: World, entity: EntityId): readonly ActiveEffect[] {
  if (!world.exists(entity)) return [];
  return world.get(entity, ActiveEffects)?.list ?? [];
}

/** Composed modifier factors of all active buffs/debuffs of the entity (`composeModifiers`). */
export function effectFactorsOf(world: World, entity: EntityId): StatFactors {
  return composeModifiers(effectsOf(world, entity).flatMap((effect) => effect.modifiers));
}

/**
 * R2.1: takes roots and slowness off; what else such a debuff does stays. A stagger is none of them. Returns whether it
 * found any.
 */
export function cleanse(ctx: SimContext, entity: EntityId, what: readonly Hold[]): boolean {
  const { world, bus } = ctx;
  const before = effectsOf(world, entity);
  const after = before.map((effect) => withoutHolds(effect, what));
  if (after.every((effect, i) => effect === before[i])) return false;
  storeEffects(
    world,
    entity,
    after.filter((effect) => !isSpent(effect)),
  );
  for (const { skillId, key, kind } of after.filter(isSpent)) {
    bus.emit('effects.removed', { entity, skillId, key, kind, reason: 'cleared' });
  }
  reapplyEffects(ctx, entity);
  return true;
}

/** R2.1: true while the entity is staggered: what opens a finisher asks this. Whether it can act at all says `isStopped`. */
export function isStaggered(world: World, entity: EntityId): boolean {
  return effectsOf(world, entity).some((effect) => effect.stagger === true);
}

/** D2: true while the entity can do nothing, staggered or only stopped. `combat` waits by its swing timer, `ai` and `skills` ask here. */
export function isStopped(world: World, entity: EntityId): boolean {
  return effectsOf(world, entity).some(isStop);
}

/** True while an active debuff roots the entity. */
export function isRooted(world: World, entity: EntityId): boolean {
  return effectsOf(world, entity).some((effect) => effect.root);
}
