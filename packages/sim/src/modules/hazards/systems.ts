import type { HazardRules } from '@ronnage/content-schema';
import { hazardBurn, hazardProbes } from '@ronnage/shared';
import type { EntityId, SimContext, SystemDef } from '../../core';
import { Immobile } from '../movement';
import { Player } from '../presence';
import { hazardAt, hazardGridFor, InZone, Position, type HazardGrid } from '../spatial';
import { applyDamage, Health, isAlive, isEndless } from '../vitals';
import { HazardShelter, HazardTrace } from './components';
import { HAZARDS_SYSTEMS } from './types';

/** A longer way in one tick is a jump (teleport, landing), never a walk (super mode: 27 m/s = 2.7 m). */
const JUMP_M = 4;
/** Own movement that ends the shelter (m). */
const SHELTER_LEAVE_M = 0.5;

/** The ground touched last on the way of this tick, null = none. */
function touched(grid: HazardGrid, from: Position, to: Position): string | null {
  let hazard: string | null = null;
  for (const { x, z } of hazardProbes(from, to, JUMP_M)) hazard = hazardAt(grid, x, z) ?? hazard;
  return hazard;
}

function isSheltered(ctx: SimContext, entity: EntityId, position: Position): boolean {
  const { world, clock } = ctx;
  const shelter = world.get(entity, HazardShelter);
  if (!shelter) return false;
  const moved = Math.hypot(position.x - shelter.x, position.z - shelter.z) > SHELTER_LEAVE_M;
  if (shelter.away || (!moved && clock.nowMs < shelter.untilMs)) return true;
  world.remove(entity, HazardShelter);
  return false;
}

function burn(ctx: SimContext, rules: HazardRules, grid: HazardGrid, entity: EntityId): void {
  const { world, bus, clock } = ctx;
  const now = clock.nowMs;
  const position = world.require(entity, Position);
  const last = world.get(entity, HazardTrace);
  // A root (the web of a crawler) shelters too: nobody burns who cannot act.
  const rooted = isAlive(world, entity) && world.has(entity, Immobile);
  const safe =
    rooted ||
    !isAlive(world, entity) ||
    isEndless(world, entity) ||
    isSheltered(ctx, entity, position);
  const contact = safe ? null : touched(grid, last ? { ...position, ...last } : position, position);
  // Harmless ground is by far the most common answer: nothing is written until the character moved.
  if (last && !rooted && contact === null && last.hazard === null && last.x === position.x) {
    if (last.z === position.z) return;
  }
  const before = last?.hazard ?? null;
  const held = !safe && last !== undefined && now - last.touchedAtMs < rules.release_ms;
  const hazard = contact ?? (held ? before : null);
  const burns = contact !== null && now >= (last?.nextBurnMs ?? 0);
  world.add(entity, HazardTrace, {
    x: position.x,
    z: position.z,
    hazard,
    touchedAtMs: contact !== null ? now : (last?.touchedAtMs ?? Number.NEGATIVE_INFINITY),
    // After a root there is one interval to step off.
    nextBurnMs: burns || rooted ? now + rules.interval_ms : (last?.nextBurnMs ?? 0),
  });
  if (hazard !== before) bus.emit('hazards.changed', { entity, hazard });
  const rule = burns ? rules.grounds[contact as keyof HazardRules['grounds']] : undefined;
  if (!rule || contact === null) return;
  const { hp, maxHp } = world.require(entity, Health);
  const amount = hazardBurn(maxHp, rule.hp_pct_per_s, rules.interval_ms);
  bus.emit('hazards.burned', { entity, hazard: contact, amount, killed: amount >= hp });
  applyDamage(ctx, entity, amount, null, contact);
}

/**
 * `hazards.burn` (update, order 30: after movement, fights and effects of the tick, before the channels of `travel` and
 * `quests`, which a burn interrupts like a hit). Players only: no creature is ever hurt by the ground, so nobody can
 * let it do the killing (docs/milestones/M4.18.md §2.2).
 */
export const burnSystem: SystemDef = {
  id: HAZARDS_SYSTEMS.burn,
  phase: 'update',
  order: 30,
  run(ctx) {
    const rules = ctx.content.balance.hazards;
    if (!rules) return;
    for (const entity of ctx.world.query(Player, Position, InZone, Health)) {
      const grid = hazardGridFor(ctx.content, ctx.world.require(entity, InZone).zoneId);
      if (grid) burn(ctx, rules, grid, entity);
    }
  },
};
