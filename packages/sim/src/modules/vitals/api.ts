import { applyModifiers, type ModifiableStats, NEUTRAL_FACTORS } from '@ronnage/shared';
import type { EntityId, SimContext, World } from '../../core';
import { setImmobile, stopMoving } from '../movement';
import { Position } from '../spatial';
import {
  CombatStats,
  Dead,
  Endless,
  Exposed,
  Faction,
  Rising,
  GearBonus,
  Health,
  Mana,
  OneHit,
  RegenCarry,
  RegenFactor,
  RegenPause,
  RegenSources,
  StatModifiers,
  type FactionId,
  type GearBonusComponent,
} from './components';
import { damageFactorOf } from './factor';
import { markInCombat } from './fight';
import { shieldOf, soakOf, spendShield } from './shield';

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
 *
 * M4.15: an `Endless` target keeps full HP and never dies; everything else (combat marks, the
 * `vitals.damaged` event with the amount) happens as usual.
 *
 * M4.18 (docs/milestones/M4.18.md §2): `hazard` = the ground did it (`source` null). That is no fight: nobody is
 * marked in combat, only the regeneration of the target rests (`pauseRegen`); both events carry the id.
 *
 * R2.1: a shield takes its part first. A blow it takes whole is a blow all the same (marks, `vitals.damaged` with `amount` 0).
 */
export function applyDamage(
  ctx: SimContext,
  target: EntityId,
  amount: number,
  source: EntityId | null,
  hazard?: string,
): DamageResult {
  const { world, bus, clock } = ctx;
  if (!world.exists(target)) return { hp: 0, died: false };
  const health = world.get(target, Health);
  if (!health) return { hp: 0, died: false };
  if (world.has(target, Dead)) return { hp: health.hp, died: false };
  const points = Number.isFinite(amount) ? Math.max(0, Math.floor(amount)) : 0;
  if (points === 0) return { hp: health.hp, died: false };

  const { absorbed, from, isBroken } = spendShield(ctx, target, points);
  const lost = points - absorbed;
  const hp = world.has(target, Endless) ? health.maxHp : Math.max(0, health.hp - lost);
  world.add(target, Health, { hp, maxHp: health.maxHp });
  if (hazard === undefined) markInCombat(ctx, target, source);
  else pauseRegen(ctx, target);
  if (source !== null && world.exists(source)) markInCombat(ctx, source, target);
  const by = hazard === undefined ? {} : { hazard };
  bus.emit('vitals.damaged', {
    entity: target,
    source,
    amount: lost,
    hp,
    maxHp: health.maxHp,
    ...by,
    ...(absorbed > 0 ? { absorbed } : {}),
    ...(from ? { shield: from } : {}),
  });
  if (from && isBroken) bus.emit('vitals.shield_broken', { entity: target, from, by: source });
  if (hp > 0) return { hp, died: false };

  world.add(target, Dead, { atMs: clock.nowMs, killer: source, ...by });
  stopMoving(ctx, target, 'halted');
  setImmobile(world, target, true, VITALS_MODULE_ID);
  world.remove(target, RegenCarry);
  // R3: „Naplno“ ends with its caster, like every effect.
  world.remove(target, Exposed);
  const position = world.get(target, Position);
  bus.emit('vitals.died', {
    entity: target,
    killer: source,
    x: position?.x ?? 0,
    z: position?.z ?? 0,
    ...by,
  });
  return { hp: 0, died: true };
}

/**
 * P6: a blow somebody does not feel (`isBlowSwallowed`): a blow all the same for the fight and for everybody who listens, `absorbed` is all of it.
 * Neither the health nor the shield is touched.
 */
export function swallowDamage(
  ctx: SimContext,
  target: EntityId,
  amount: number,
  source: EntityId,
): void {
  const { world, bus } = ctx;
  if (!isAlive(world, target)) return;
  const { hp, maxHp } = world.require(target, Health);
  markInCombat(ctx, target, source);
  markInCombat(ctx, source, target);
  bus.emit('vitals.damaged', {
    ...{ entity: target, source, hp, maxHp },
    ...{ amount: 0, absorbed: amount, swallowed: true },
  });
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

/** M4.18: no regeneration for `balance.hazards.regen_pause_s` from now on (a burn is no fight). */
function pauseRegen(ctx: SimContext, entity: EntityId): void {
  holdRegen(ctx, entity, (ctx.content.balance.hazards?.regen_pause_s ?? 0) * 1000);
}

/**
 * No regeneration for `ms` from now on, whether the entity is in a fight or not; never shortens a longer pause. R2.4: a fight that
 * belongs to one character goes on while the two only walk round each other (`encounters`).
 */
export function holdRegen({ world, clock }: SimContext, entity: EntityId, ms: number): void {
  if (!(ms > 0) || !world.exists(entity)) return;
  const untilMs = Math.max(world.get(entity, RegenPause)?.untilMs ?? 0, clock.nowMs + ms);
  world.add(entity, RegenPause, { untilMs });
}

/**
 * R2.4: from now on the entity stands on this side, null = on none: nobody can attack it and it attacks nobody (a creature that
 * has not begun yet, or has given up). `rising` = it has not begun yet: whoever attacks it is told to wait, until it joins any side or none.
 */
export function joinFaction(
  world: World,
  entity: EntityId,
  id: FactionId | null,
  { rising = false }: { readonly rising?: boolean } = {},
): void {
  if (!world.exists(entity)) return;
  if (rising) world.add(entity, Rising, {});
  else world.remove(entity, Rising);
  if (id === null) world.remove(entity, Faction);
  else world.add(entity, Faction, { id });
}

/** R2.4: every blow takes `factor` times as much from the entity for `ms`. */
export function setExposed(
  { world, clock }: SimContext,
  entity: EntityId,
  factor: number,
  ms: number,
): void {
  if (!world.exists(entity)) return;
  if (ms > 0) world.add(entity, Exposed, { factor, untilMs: clock.nowMs + ms });
  else world.remove(entity, Exposed);
}

/** R2.4: by how much a blow of `amount` hurts the entity now (`setExposed`); the same amount for everybody else. */
export function exposedDamage(
  { world, clock }: Pick<SimContext, 'world' | 'clock'>,
  entity: EntityId,
  amount: number,
): number {
  const exposed = world.exists(entity) ? world.get(entity, Exposed) : undefined;
  if (!exposed || clock.nowMs >= exposed.untilMs) return amount;
  return Math.round(amount * exposed.factor);
}

/**
 * What a blow of `amount` takes from the entity now, a shield included: `exposedDamage`, then the reasons of other modules (`registerDamageFactor`). A whole
 * number, and no blow becomes 0. Whoever reports a blow before `applyDamage` takes the number for both from here (`lethalHit`, poison), so the tally of
 * the loot, contributions and the numbers over the head say what was really taken; `applyDamage` itself changes nothing any more.
 */
export function takenDamage(
  ctx: Pick<SimContext, 'world' | 'clock'>,
  entity: EntityId,
  amount: number,
): number {
  const full = exposedDamage(ctx, entity, amount);
  const factor = damageFactorOf(ctx.world, entity);
  return factor === 1 || full <= 0 ? full : Math.max(1, Math.round(full * factor));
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
  /** M7: magic attack / defence (written into `CombatStats` when present). */
  matk?: number;
  mdef?: number;
}

/**
 * M4 (M4.md §5.2): writes new maximum HP/MP and CombatStats of an entity with Health (players;
 * called by `progression` on level-up). `refill` and alive → hp = maxHp, mp = maxMp; otherwise hp/mp
 * are clamped to the new maximum (a dead entity stays at hp 0). No event: the server projects the
 * change (`vitals`, `stats`). No-op for entities without Health. M4.15: `Endless` always refills.
 */
export function applyStats(
  ctx: SimContext,
  entity: EntityId,
  stats: StatsUpdate,
  refillRequested: boolean,
): void {
  const { world } = ctx;
  if (!world.exists(entity)) return;
  const health = world.get(entity, Health);
  if (!health) return;
  const alive = !world.has(entity, Dead);
  const refill = refillRequested || world.has(entity, Endless);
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
    ...(stats.matk === undefined ? {} : { matk: stats.matk }),
    ...(stats.mdef === undefined ? {} : { mdef: stats.mdef }),
  });
  if (refill && alive) world.remove(entity, RegenCarry);
}

/**
 * D1: `value` of `from` as the same share of `to`, a whole number. Down it is rounded down and up again up, so there and back gives what it was, at most, and never less a second
 * time; whoever has anything keeps at least 1 (`least`).
 */
export function sameShare(value: number, from: number, to: number, least = 0): number {
  if (value <= 0 || !(from > 0)) return 0;
  const exact = (value * to) / from;
  return Math.min(to, Math.max(least, to < from ? Math.floor(exact) : Math.ceil(exact)));
}

/**
 * D1 (docs/milestones/D1.md §4.5): like `applyStats`, but health and mana keep their share of the maximum in both directions: a body that takes other numbers („Srovnat
 * krok“) is neither healed nor hurt by it. A dead one stays dead.
 */
export function applyStatsInShare(ctx: SimContext, entity: EntityId, stats: StatsUpdate): void {
  const { world } = ctx;
  const before = world.exists(entity) ? world.get(entity, Health) : undefined;
  if (!before) return;
  const manaBefore = world.get(entity, Mana);
  applyStats(ctx, entity, stats, false);
  if (!isAlive(world, entity) || world.has(entity, Endless)) return;
  const { maxHp } = world.require(entity, Health);
  world.add(entity, Health, { hp: sameShare(before.hp, before.maxHp, maxHp, 1), maxHp });
  const mana = world.get(entity, Mana);
  if (!mana || !manaBefore) return;
  const { maxMp } = mana;
  world.add(entity, Mana, { mp: sameShare(manaBefore.mp, manaBefore.maxMp, maxMp), maxMp });
}

/** M4.8: allowed range of a `RegenFactor` (same bounds as `balance.regen.sit_factor`). */
export const REGEN_FACTOR_RANGE = { min: 1, max: 10 } as const;

/**
 * M4.8 (ADR 0025, docs/milestones/M4.8.md §5.3): sets the entity's regeneration multiplier
 * (`factor` 1 removes `RegenFactor`). `vitals.regen` multiplies the HP and MP gained per tick by it
 * (`regenPerTick` of @ronnage/shared); the out-of-combat rule is unchanged. Returns false (no-op)
 * for unknown entities, entities without Health and factors that are not finite or outside
 * `REGEN_FACTOR_RANGE`. No event. FINAL CONTRACT (designer).
 */
export function setRegenFactor(
  ctx: SimContext,
  entity: EntityId,
  factor: number,
  source = 'rest',
): boolean {
  const { world } = ctx;
  if (!world.exists(entity) || !world.has(entity, Health)) return false;
  if (
    !Number.isFinite(factor) ||
    factor < REGEN_FACTOR_RANGE.min ||
    factor > REGEN_FACTOR_RANGE.max
  ) {
    return false;
  }
  // M7 (ADR 0031 §5): one factor per source, the component holds their product (source-id order,
  // clamped to the range), so sitting (`rest`) and buffs (`effects`) compose multiplicatively.
  const bySource = { ...(world.get(entity, RegenSources)?.bySource ?? {}) };
  if (factor === 1) delete bySource[source];
  else bySource[source] = factor;
  const ids = Object.keys(bySource).sort();
  if (ids.length === 0) {
    world.remove(entity, RegenSources);
    world.remove(entity, RegenFactor);
    return true;
  }
  world.add(entity, RegenSources, { bySource });
  const product = ids.reduce((acc, id) => acc * (bySource[id] ?? 1), 1);
  const composed = Math.min(REGEN_FACTOR_RANGE.max, Math.max(REGEN_FACTOR_RANGE.min, product));
  if (composed === 1) world.remove(entity, RegenFactor);
  else world.add(entity, RegenFactor, { factor: composed });
  return true;
}

/** M4.8: the entity's regeneration multiplier (1 when it has no `RegenFactor`). */
export function regenFactorOf(world: World, entity: EntityId): number {
  if (!world.exists(entity)) return 1;
  return world.get(entity, RegenFactor)?.factor ?? 1;
}

/** M5: the gear bonus of an entity (zero when it has none). */
export function gearBonusOfEntity(world: World, entity: EntityId): GearBonusComponent {
  const bonus = world.exists(entity) ? world.get(entity, GearBonus) : undefined;
  return bonus
    ? { ...bonus }
    : { patk: 0, pdef: 0, matk: 0, mdef: 0, atkSpeedPct: 0, maxHp: 0, maxMp: 0 };
}

/**
 * M5: stores the gear bonus of an entity with Health (`inventory` after an equipment change).
 * Does NOT recompute stats: call `refreshStats` of `progression` afterwards. No event.
 */
export function setGearBonus(world: World, entity: EntityId, bonus: GearBonusComponent): void {
  if (!world.exists(entity) || !world.has(entity, Health)) return;
  world.add(entity, GearBonus, { ...bonus });
}

/** M5: what `restoreVitals` actually added (after clamping to the maxima). */
export interface RestoreResult {
  hp: number;
  mp: number;
}

/**
 * M5 (consumables, M5.md §4.4): adds up to `hp` HP and `mp` MP to an ALIVE entity, clamped to the
 * maxima (integers, negative amounts count as 0); `{0, 0}` for dead or unknown entities. Does not
 * touch CombatClock (drinking is not combat). No event: the server projects `vitals`.
 */
export function restoreVitals(
  ctx: SimContext,
  entity: EntityId,
  amounts: { hp?: number; mp?: number },
): RestoreResult {
  const { world } = ctx;
  if (!isAlive(world, entity)) return { hp: 0, mp: 0 };
  const points = (value: number | undefined): number =>
    value !== undefined && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
  const result: RestoreResult = { hp: 0, mp: 0 };
  const health = world.require(entity, Health);
  const hp = Math.min(points(amounts.hp), Math.max(0, health.maxHp - health.hp));
  if (hp > 0) {
    world.add(entity, Health, { hp: health.hp + hp, maxHp: health.maxHp });
    result.hp = hp;
  }
  const mana = world.get(entity, Mana);
  if (mana) {
    const mp = Math.min(points(amounts.mp), Math.max(0, mana.maxMp - mana.mp));
    if (mp > 0) {
      world.add(entity, Mana, { mp: mana.mp + mp, maxMp: mana.maxMp });
      result.mp = mp;
    }
  }
  return result;
}

/**
 * M7 (ADR 0031 §4): sets the buff/debuff factors of an entity's combat stats (`null` or all
 * factors 1 removes `StatModifiers`). Written only by the `effects` module (composed with
 * `composeModifiers` of @ronnage/shared). No event. FINAL CONTRACT (designer).
 */
export function setStatModifiers(
  ctx: SimContext,
  entity: EntityId,
  factors: StatModifiers | null,
): void {
  const { world } = ctx;
  if (!world.exists(entity)) return;
  const neutral =
    factors === null ||
    (factors.patk === 1 &&
      factors.pdef === 1 &&
      factors.matk === 1 &&
      factors.mdef === 1 &&
      factors.atkSpeed === 1);
  if (neutral) world.remove(entity, StatModifiers);
  else world.add(entity, StatModifiers, { ...factors });
}

/**
 * M7: the fighting numbers of an entity = `CombatStats` with `StatModifiers` applied
 * (`applyModifiers` of @ronnage/shared, attack speed floored at `balance.stats.min_atk_speed`), or
 * undefined without CombatStats. `combat` (swings) and `skills` (damage, heals) read stats only
 * through this. FINAL CONTRACT (designer).
 */
export function effectiveCombatStats(
  ctx: Pick<SimContext, 'world' | 'content'>,
  entity: EntityId,
): CombatStats | undefined {
  const { world } = ctx;
  if (!world.exists(entity)) return undefined;
  const base = world.get(entity, CombatStats);
  if (!base) return undefined;
  return withStatModifiers(ctx, entity, base);
}

/**
 * M7: `stats` with the entity's `StatModifiers` applied - the single rule behind
 * `effectiveCombatStats` and `progression.effectiveStatSheetOf` (`applyModifiers` of
 * @ronnage/shared, attack speed floored at `balance.stats.min_atk_speed`). Returns `stats` itself
 * when no modifier is active.
 */
export function withStatModifiers<T extends ModifiableStats>(
  ctx: Pick<SimContext, 'world' | 'content'>,
  entity: EntityId,
  stats: T,
): T {
  const { world, content } = ctx;
  const mods = world.exists(entity) ? world.get(entity, StatModifiers) : undefined;
  if (!mods) return stats;
  return applyModifiers(
    stats,
    { ...NEUTRAL_FACTORS, ...mods },
    content.balance.stats.min_atk_speed,
  );
}

/**
 * M7: raises HP of an alive entity by `amount` (floored, clamped at maxHp) and emits
 * `vitals.healed` when something was restored. Does not mark either side in combat. Returns the
 * HP actually restored (0 for dead/unknown entities). FINAL CONTRACT (designer).
 */
export function applyHeal(
  ctx: SimContext,
  target: EntityId,
  amount: number,
  source: EntityId | null,
): number {
  const { world, bus } = ctx;
  if (!isAlive(world, target)) return 0;
  const health = world.require(target, Health);
  const points = Number.isFinite(amount) ? Math.max(0, Math.floor(amount)) : 0;
  const hp = Math.min(health.maxHp, health.hp + points);
  const restored = hp - health.hp;
  if (restored <= 0) return 0;
  world.add(target, Health, { hp, maxHp: health.maxHp });
  bus.emit('vitals.healed', { entity: target, source, amount: restored, hp, maxHp: health.maxHp });
  return restored;
}

/**
 * M7: spends `amount` MP (integer >= 0) of an entity with Mana. Returns false (and spends nothing)
 * when it has less or no Mana; `amount` 0 always succeeds. No event (the server projects `vitals`).
 * M4.15: an `Endless` entity with Mana always succeeds and keeps its MP. FINAL CONTRACT (designer).
 */
export function spendMana(ctx: SimContext, entity: EntityId, amount: number): boolean {
  const { world } = ctx;
  const points = Number.isFinite(amount) ? Math.max(0, Math.floor(amount)) : 0;
  if (points === 0) return true;
  if (!world.exists(entity)) return false;
  const mana = world.get(entity, Mana);
  if (mana && world.has(entity, Endless)) return true;
  if (!mana || mana.mp < points) return false;
  world.add(entity, Mana, { mp: mana.mp - points, maxMp: mana.maxMp });
  return true;
}

/**
 * M4.15 (docs/milestones/M4.15.md §6, module `gm`): switches the staff test mode "endless health and
 * mana" of an entity with Health. Turning it on fills HP and MP of a living entity (a dead one stays
 * dead until it respawns). Idempotent, no event (the server projects `vitals`).
 */
export function setEndless(ctx: SimContext, entity: EntityId, on: boolean, by = 'gm'): void {
  const { world } = ctx;
  if (!world.exists(entity) || !world.has(entity, Health)) return;
  if (!on) {
    world.remove(entity, Endless);
    return;
  }
  world.add(entity, Endless, { by });
  healFull(ctx, entity);
}

/** M4.15: switches the staff test mode "kill a mob with one hit" of an entity. Idempotent. */
export function setOneHit(ctx: SimContext, entity: EntityId, on: boolean, by = 'gm'): void {
  const { world } = ctx;
  if (!world.exists(entity)) return;
  if (on) world.add(entity, OneHit, { by });
  else world.remove(entity, OneHit);
}

/** M4.15: true while the entity has the staff test mode "endless health and mana". */
export function isEndless(world: World, entity: EntityId): boolean {
  return world.exists(entity) && world.has(entity, Endless);
}

/** M4.15: true while the entity kills mobs with one hit (staff test mode). */
export function hasOneHit(world: World, entity: EntityId): boolean {
  return world.exists(entity) && world.has(entity, OneHit);
}

/** A resolved swing or skill hit before it is applied. */
export interface HitOutcome {
  /** The whole blow, the part of a shield included. */
  dmg: number;
  crit: boolean;
  miss: boolean;
}

/**
 * M4.15: the outcome `combat` and `skills` report and apply. A hit of a `OneHit` source on a mob
 * never misses and deals at least the mob's HP (and shield); everything else passes through unchanged. Players
 * are never affected. `killed` = this hit takes the target to 0 HP (never an `Endless` one). Pure:
 * draws no random numbers, so the rng streams stay the same with the mode on or off. R2.1: `absorbed` = the part a shield
 * takes; events tell it apart from the damage to the health. R2.4: an exposed target takes more, one that many fight takes less
 * (`takenDamage`).
 */
export function lethalHit(
  ctx: Pick<SimContext, 'world' | 'clock'>,
  src: EntityId,
  dst: EntityId,
  outcome: HitOutcome,
): HitOutcome & { killed: boolean; absorbed: number } {
  const { world } = ctx;
  const hp = (world.exists(dst) ? world.get(dst, Health)?.hp : undefined) ?? 0;
  const certain = hp > 0 && hasOneHit(world, src) && world.get(dst, Faction)?.id === 'monster';
  const miss = certain ? false : outcome.miss;
  const full = takenDamage(ctx, dst, outcome.dmg);
  const dmg = certain ? Math.max(full, hp + shieldOf(ctx, dst).shield) : full;
  const absorbed = miss ? 0 : soakOf(ctx, dst, dmg);
  const killed = !miss && dmg - absorbed >= hp && !isEndless(world, dst);
  return { dmg, crit: outcome.crit, miss, killed, absorbed };
}
