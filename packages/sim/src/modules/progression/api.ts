import { addXp, derivePlayerStats, xpRequired } from '@ronnage/shared';
import type { EntityId, SimContext, World } from '../../core';
import { Player } from '../presence';
import { applyStats } from '../vitals';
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
      const stats = derivePlayerStats(cls, advance.level, balance);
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
