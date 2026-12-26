import { addXp, clampXpFactor, derivePlayerStats, xpRequired } from '@ronnage/shared';
import type { EntityId, SimContext, World } from '../../core';
import { Player } from '../presence';
import { applyStats, gearBonusOfEntity, withStatModifiers } from '../vitals';
import { Experience, Level, StatSheet } from './components';

/** Non-negative integer amount; non-finite → 0. */
function amountOf(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
}

/** Class of a player entity, undefined when unknown. */
function classOf(world: World, content: SimContext['content'], entity: EntityId) {
  const classId = world.get(entity, Player)?.classId;
  if (classId === undefined || !Object.hasOwn(content.classes, classId)) return undefined;
  return content.classes[classId];
}

/** Level/XP/SP snapshot of a player (`progressOf`). */
export interface ProgressSnapshot {
  level: number;
  /** Progress inside the current level. */
  xp: number;
  /** XP needed for the next level (`xpRequired`), 0 at the cap. */
  xpToNext: number;
  sp: number;
}

/** Outcome of `grantXp`. */
export interface GrantResult {
  level: number;
  xp: number;
  sp: number;
  /** Levels gained by this grant (0 = none). */
  gained: number;
}

/**
 * Adds XP/SP to a player with `Level`/`Experience` (M4.md §5.3): `addXp` from @ronnage/shared with
 * `balance.progression.xp_to_next` and `balance.xp_curve.max_level`; on level-up recomputes
 * `StatSheet` and calls `applyStats(…, refill = true)`, emits `progression.leveled_up`; then emits
 * `progression.xp_gained` when xp > 0 or sp > 0. Amounts are floored and clamped at >= 0. Returns
 * null (no-op) for entities without Level/Experience. Usable by tests and tools.
 */
export function grantXp(
  ctx: SimContext,
  entity: EntityId,
  xp: number,
  sp: number,
  source: EntityId | null,
): GrantResult | null {
  const { world, bus, content } = ctx;
  if (!world.exists(entity)) return null;
  const level = world.get(entity, Level);
  const experience = world.get(entity, Experience);
  if (!level || !experience) return null;
  const xpAmount = amountOf(xp);
  const spAmount = amountOf(sp);
  const { balance } = content;
  const advance = addXp(
    level.level,
    experience.xp,
    xpAmount,
    balance.progression.xp_to_next,
    balance.xp_curve.max_level,
  );
  const spTotal = experience.sp + spAmount;
  world.add(entity, Experience, { xp: advance.xp, sp: spTotal });
  if (advance.gained > 0) {
    world.add(entity, Level, { level: advance.level });
    const cls = classOf(world, content, entity);
    if (cls) {
      const stats = derivePlayerStats(
        cls,
        advance.level,
        balance,
        gearBonusOfEntity(world, entity),
      );
      world.add(entity, StatSheet, { attributes: { ...cls.attributes }, stats });
      applyStats(ctx, entity, stats, true);
    }
    bus.emit('progression.leveled_up', {
      entity,
      level: advance.level,
      previousLevel: level.level,
    });
  }
  if (xpAmount > 0 || spAmount > 0) {
    bus.emit('progression.xp_gained', {
      entity,
      xp: xpAmount,
      sp: spAmount,
      source,
      level: advance.level,
      totalXpInLevel: advance.xp,
    });
  }
  return { level: advance.level, xp: advance.xp, sp: spTotal, gained: advance.gained };
}

/** R3: takes skill points for something learned; false (and none taken) when there are fewer. The owner sees it in the next `progress`. */
export function spendSp({ world }: SimContext, entity: EntityId, amount: number): boolean {
  const experience = world.exists(entity) ? world.get(entity, Experience) : undefined;
  if (!experience || !(amount >= 0) || experience.sp < amount) return false;
  world.add(entity, Experience, { ...experience, sp: experience.sp - amount });
  return true;
}

/** Level/XP/SP of a player, undefined without `Level`/`Experience` (M4.md §5.3). */
export function progressOf(
  world: World,
  content: SimContext['content'],
  entity: EntityId,
): ProgressSnapshot | undefined {
  if (!world.exists(entity)) return undefined;
  const level = world.get(entity, Level);
  const experience = world.get(entity, Experience);
  if (!level || !experience) return undefined;
  const { balance } = content;
  return {
    level: level.level,
    xp: experience.xp,
    xpToNext: xpRequired(level.level, balance.progression.xp_to_next, balance.xp_curve.max_level),
    sp: experience.sp,
  };
}

/** Character sheet of a player (attributes + derived stats), undefined without `StatSheet`. */
export function statSheetOf(world: World, entity: EntityId): StatSheet | undefined {
  if (!world.exists(entity)) return undefined;
  return world.get(entity, StatSheet);
}

/**
 * M5 (docs/milestones/M5.md §4.2): recomputes the player's stats at its current level with its
 * current gear bonus (`vitals.gearBonusOfEntity`): `StatSheet` and `vitals.applyStats(…, refill =
 * false)` (HP/MP clamped to the new maxima), then emits `progression.stats_changed` when the derived
 * stats changed. No-op without Level/class. Called by `inventory` after an equipment change.
 */
export function refreshStats(ctx: SimContext, entity: EntityId): void {
  const { world, bus, content } = ctx;
  if (!world.exists(entity)) return;
  const level = world.get(entity, Level);
  const cls = classOf(world, content, entity);
  if (!level || !cls) return;
  const stats = derivePlayerStats(
    cls,
    level.level,
    content.balance,
    gearBonusOfEntity(world, entity),
  );
  const before = world.get(entity, StatSheet)?.stats;
  world.add(entity, StatSheet, { attributes: { ...cls.attributes }, stats });
  applyStats(ctx, entity, stats, false);
  const changed =
    before === undefined ||
    (Object.keys(stats) as (keyof typeof stats)[]).some((key) => stats[key] !== before[key]);
  if (changed) bus.emit('progression.stats_changed', { entity });
}

/**
 * M7 (review fix architecture-3): the sheet with the active buff/debuff factors applied to its
 * derived stats (`vitals.withStatModifiers`, the same rule as the swing's `effectiveCombatStats`),
 * so the server only projects it into `stats`. Neutral modifiers return the stored sheet.
 */
export function effectiveStatSheetOf(
  ctx: Pick<SimContext, 'world' | 'content'>,
  entity: EntityId,
): StatSheet | undefined {
  const sheet = statSheetOf(ctx.world, entity);
  if (!sheet) return undefined;
  const stats = withStatModifiers(ctx, entity, sheet.stats);
  return stats === sheet.stats ? sheet : { ...sheet, stats };
}

/** M5.1: XP boost factor per simulation (module state; absent = 1). */
const xpFactors = new WeakMap<World, number>();

/**
 * M5.1 (ADR 0033, docs/milestones/M5.1.md §6.4): sets the XP boost factor of the simulation (one
 * per world, default 1), clamped with `clampXpFactor(factor, maxFactor)` from @ronnage/shared
 * (`maxFactor` = content `events.xp_boost.max_factor`, 1 without the events part). Kill XP
 * (`spawn.mob_killed` → `killReward(…, xpFactorOf(world))`) uses it; event rewards and SP do not.
 * Returns the factor now in effect. Called only by the `events` module (`events.set_xp_boost`).
 */
export function setXpFactor(ctx: SimContext, factor: number): number {
  const maxFactor = ctx.content.events?.xp_boost.max_factor ?? 1;
  const clamped = clampXpFactor(factor, maxFactor);
  if (clamped === 1) xpFactors.delete(ctx.world);
  else xpFactors.set(ctx.world, clamped);
  return clamped;
}

/** M5.1: the XP boost factor in effect (1 = none). */
export function xpFactorOf(world: World): number {
  return xpFactors.get(world) ?? 1;
}
