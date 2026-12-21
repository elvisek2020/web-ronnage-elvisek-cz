import type { EntityId, SimContext, World } from '../../core';
import { setImmobile, stopMoving } from '../movement';
import { Position } from '../spatial';
import { CombatClock, CombatStats, Dead, Health, Mana, RegenCarry } from './components';

/** Module id written into `Immobile.by` on death. */
export const VITALS_MODULE_ID = 'vitals';

/** Result of `applyDamage`. */
export interface DamageResult {
  /** HP after the hit. */
  hp: number;
  /** This hit killed the entity. */
  died: boolean;
}

/**
 * Lowers HP by `amount` (integer > 0; clamped at 0) of an alive entity with Health, marks both
 * entities in combat, emits `vitals.damaged`; at 0 HP adds `Dead`, stops movement (`stopMoving`),
 * sets `Immobile` and emits `vitals.died` (M3.md §5.3). No-op `{ hp, died: false }` for dead or
 * unknown entities (hp 0 when unknown).
 */
export function applyDamage(
  ctx: SimContext,
  target: EntityId,
  amount: number,
  source: EntityId | null,
): DamageResult {
  const { world, bus, clock } = ctx;
  if (!world.exists(target)) return { hp: 0, died: false };
  const health = world.get(target, Health);
  if (!health) return { hp: 0, died: false };
  if (world.has(target, Dead)) return { hp: health.hp, died: false };
  const points = Number.isFinite(amount) ? Math.max(0, Math.floor(amount)) : 0;
  if (points === 0) return { hp: health.hp, died: false };

  const hp = Math.max(0, health.hp - points);
  world.add(target, Health, { hp, maxHp: health.maxHp });
  markInCombat(ctx, target);
  if (source !== null && world.exists(source)) markInCombat(ctx, source);
  bus.emit('vitals.damaged', { entity: target, source, amount: points, hp, maxHp: health.maxHp });
  if (hp > 0) return { hp, died: false };

  world.add(target, Dead, { atMs: clock.nowMs, killer: source });
  stopMoving(ctx, target, 'halted');
  setImmobile(world, target, true, VITALS_MODULE_ID);
  world.remove(target, RegenCarry);
  const position = world.get(target, Position);
  bus.emit('vitals.died', {
    entity: target,
    killer: source,
    x: position?.x ?? 0,
    z: position?.z ?? 0,
  });
  return { hp: 0, died: true };
}

/** Sets HP (and MP) of an alive entity to the maximum (ai: leash reset). No event. */
export function healFull(ctx: SimContext, entity: EntityId): void {
  const { world } = ctx;
  if (!isAlive(world, entity)) return;
  const health = world.require(entity, Health);
  if (health.hp !== health.maxHp)
    world.add(entity, Health, { hp: health.maxHp, maxHp: health.maxHp });
  const mana = world.get(entity, Mana);
  if (mana && mana.mp !== mana.maxMp)
    world.add(entity, Mana, { mp: mana.maxMp, maxMp: mana.maxMp });
  world.remove(entity, RegenCarry);
}

/** Records that the entity just took part in a fight (a miss counts too). */
export function markInCombat(ctx: SimContext, entity: EntityId): void {
  const { world } = ctx;
  if (!world.exists(entity) || !world.has(entity, Health)) return;
  world.add(entity, CombatClock, { lastMs: ctx.clock.nowMs });
}

/**
 * True when the entity dealt or took a hit (CombatClock) less than `balance.regen.out_of_combat_s`
 * ago, i.e. it does not regenerate yet. The server uses it for the combat-logout linger.
 */
export function isInCombat(
  ctx: Pick<SimContext, 'world' | 'clock' | 'content'>,
  entity: EntityId,
): boolean {
  const { world, clock, content } = ctx;
  if (!world.exists(entity)) return false;
  const clockOf = world.get(entity, CombatClock);
  if (!clockOf) return false;
  return clock.nowMs - clockOf.lastMs < content.balance.regen.out_of_combat_s * 1000;
}

/** True when the entity exists, has Health and no Dead. */
export function isAlive(world: World, entity: EntityId): boolean {
  return world.exists(entity) && world.has(entity, Health) && !world.has(entity, Dead);
}

/** HP in percent for the state: ceil(hp / maxHp * 100), clamped to 1..100 while alive, 0 when dead. */
export function hpPercent(hp: number, maxHp: number): number {
  if (!(maxHp > 0) || hp <= 0) return 0;
  return Math.min(100, Math.max(1, Math.ceil((hp / maxHp) * 100)));
}

/** Derived numbers `applyStats` writes (a subset of `DerivedStats` from @ronnage/shared). */
export interface StatsUpdate {
  maxHp: number;
  maxMp: number;
  patk: number;
  pdef: number;
  atkSpeed: number;
  attackRange: number;
  critChance: number;
}

/**
 * M4 (M4.md §5.2): writes new maximum HP/MP and CombatStats of an entity with Health (players;
 * called by `progression` on level-up). `refill` and alive → hp = maxHp, mp = maxMp; otherwise hp/mp
 * are clamped to the new maximum (a dead entity stays at hp 0). No event: the server projects the
 * change (`vitals`, `stats`). No-op for entities without Health.
 */
export function applyStats(
  ctx: SimContext,
  entity: EntityId,
  stats: StatsUpdate,
  refill: boolean,
): void {
  const { world } = ctx;
  if (!world.exists(entity)) return;
  const health = world.get(entity, Health);
  if (!health) return;
  const alive = !world.has(entity, Dead);
  const maxHp = Math.max(1, Math.round(stats.maxHp));
  const hp = !alive ? 0 : refill ? maxHp : Math.min(health.hp, maxHp);
  world.add(entity, Health, { hp, maxHp });
  const mana = world.get(entity, Mana);
  if (mana) {
    const maxMp = Math.max(0, Math.round(stats.maxMp));
    const mp = refill && alive ? maxMp : Math.min(mana.mp, maxMp);
    world.add(entity, Mana, { mp, maxMp });
  }
  world.add(entity, CombatStats, {
    patk: stats.patk,
    pdef: stats.pdef,
    atkSpeed: stats.atkSpeed,
    attackRange: stats.attackRange,
    critChance: stats.critChance,
  });
  if (refill && alive) world.remove(entity, RegenCarry);
}
