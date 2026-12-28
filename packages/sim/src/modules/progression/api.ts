import type { CharacterClass } from '@ronnage/content-schema';
import {
  addXp,
  cappedGear,
  clampXpFactor,
  derivePlayerStats,
  shopGearOf,
  xpRequired,
  type DerivedStats,
  type GearBonus,
} from '@ronnage/shared';
import type { EntityId, SimContext, World } from '../../core';
import { Player } from '../presence';
import {
  applyStats,
  applyStatsInShare,
  gearBonusOfEntity,
  Health,
  Mana,
  sameShare,
  withStatModifiers,
} from '../vitals';
import { Body, Experience, Level, StatSheet } from './components';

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
      // D1: in step it is the body that is refreshed, with the numbers of the friend's level.
      const stats = derivedOf(ctx, entity, cls);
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
  const stats = derivedOf(ctx, entity, cls);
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

// --- D1 (docs/milestones/D1.md §4.5, ADR 0099): the level of the body -------------------------------------

/**
 * The level whose numbers the body has: the own one, or the one of the friend it is in step with („Srovnat krok“). Only for what a fight asks: the numbers of the body, how
 * tough it makes a creature, whom a creature gives up. Everything else (skills, quests, shops, the sea, saves) asks `Level`.
 */
export function bodyLevelOf(world: World, entity: EntityId): number {
  const own = world.get(entity, Level)?.level ?? 1;
  return Math.min(own, world.get(entity, Body)?.level ?? own);
}

/** What the best pieces of the shops add, by class and level: computed once for a content, because it is the same for everybody. */
const caps = new WeakMap<SimContext['content']['shops'], Map<string, GearBonus>>();

function gearCapOf(content: SimContext['content'], classId: string, level: number): GearBonus {
  let known = caps.get(content.shops);
  if (!known) caps.set(content.shops, (known = new Map<string, GearBonus>()));
  const key = `${classId}:${level}`;
  let cap = known.get(key);
  if (!cap) known.set(key, (cap = shopGearOf(content, classId, level)));
  return cap;
}

/** @internal The numbers of a class at the level of the body, in step in no better gear than the shops of that level sell. `own` = as without a step. */
export function derivedOf(
  { world, content }: Pick<SimContext, 'world' | 'content'>,
  entity: EntityId,
  cls: CharacterClass,
  { own = false }: { own?: boolean } = {},
): DerivedStats {
  const level = world.get(entity, Level)?.level ?? 1;
  const body = own ? level : bodyLevelOf(world, entity);
  const gear = gearBonusOfEntity(world, entity);
  return derivePlayerStats(
    cls,
    body,
    content.balance,
    body < level ? cappedGear(gear, gearCapOf(content, cls.id, body)) : gear,
  );
}

/**
 * Health and mana as the character has them with its own strength: what is stored. In step the body has less of both, and its share counts. Undefined without the
 * component.
 */
export function ownVitalsOf(
  ctx: Pick<SimContext, 'world' | 'content'>,
  entity: EntityId,
): { hp: number | undefined; mp: number | undefined } {
  const { world, content } = ctx;
  const [health, mana] = [world.get(entity, Health), world.get(entity, Mana)];
  const cls = world.has(entity, Body) ? classOf(world, content, entity) : undefined;
  if (!cls) return { hp: health?.hp, mp: mana?.mp };
  const own = derivedOf(ctx, entity, cls, { own: true });
  return {
    hp: health && sameShare(health.hp, health.maxHp, own.maxHp, 1),
    mp: mana && sameShare(mana.mp, mana.maxMp, own.maxMp),
  };
}

/** @internal In step with a friend of this level (null = with nobody): the body takes the numbers, health and mana keep their share. */
export function setBody(ctx: SimContext, entity: EntityId, body: Body | null): void {
  const { world, bus, content } = ctx;
  if (!world.exists(entity)) return;
  if (body) world.add(entity, Body, body);
  else world.remove(entity, Body);
  const cls = classOf(world, content, entity);
  if (!cls || !world.has(entity, Level)) return;
  const stats = derivedOf(ctx, entity, cls);
  world.add(entity, StatSheet, { attributes: { ...cls.attributes }, stats });
  applyStatsInShare(ctx, entity, stats);
  bus.emit('progression.stats_changed', { entity });
}
