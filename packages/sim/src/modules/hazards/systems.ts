import type { HazardRules } from '@ronnage/content-schema';
import { carrierOf, hazardBurn, hazardProbes, insideMark } from '@ronnage/shared';
import type { EntityId, SimContext, SystemDef } from '../../core';
import { Immobile } from '../movement';
import { Player, Private } from '../presence';
import { hazardGridFor, type HazardGrid, InZone, Position } from '../spatial';
import { applyDamage, Health, isAlive, isEndless, soakOf } from '../vitals';
import {
  burningAt as burningIn,
  burningOn,
  isSheltered,
  livePatches,
  patchesByCharacter,
  patchesFor,
} from './api';
import { HazardCrust, HazardPatch, HazardShelter, HazardTrace } from './components';
import { beginToMelt, crustsByCharacter, crustsOf, endCrusts } from './crusts';
import { HAZARDS_SYSTEMS } from './types';

/** A longer way in one tick is a jump (teleport, landing), never a walk (super mode: 27 m/s = 2.7 m). */
const JUMP_M = 4;

/** Everything that burns in the zone of a character this tick: the ground of the map and what creatures laid on it. */
interface Fire {
  hazard: string;
  /** The patch, absent = ground of the map. */
  patch?: EntityId;
}
type BurningAt = (x: number, z: number, isEnd: boolean) => Fire | null;

/** The ground touched last on the way of this tick, null = none. */
function touched(burningAt: BurningAt, from: Position, to: Position): Fire | null {
  let hazard: Fire | null = null;
  for (const { x, z } of hazardProbes(from, to, JUMP_M)) {
    hazard = burningAt(x, z, x === to.x && z === to.z) ?? hazard;
  }
  return hazard;
}

/**
 * Does the way of this tick lie wholly outside the part of the map that holds its burning ground (one cell of margin)? The box around both ends
 * holds every point `touched` would ask about. Hardly anybody is ever near such ground, and the probes of everybody else were a tenth of a tick.
 */
function isFarFromGround(
  grid: HazardGrid | null,
  from: Position | HazardTrace,
  to: Position,
): boolean {
  if (!grid) return true;
  const { bounds, cellSize } = grid;
  return (
    Math.max(from.x, to.x) < (bounds.c0 - 1) * cellSize ||
    Math.min(from.x, to.x) > (bounds.c1 + 2) * cellSize ||
    Math.max(from.z, to.z) < (bounds.r0 - 1) * cellSize ||
    Math.min(from.z, to.z) > (bounds.r1 + 2) * cellSize
  );
}

/** Drops a shelter that is over. */
function isStillSheltered(ctx: SimContext, entity: EntityId): boolean {
  if (isSheltered(ctx, entity)) return true;
  ctx.world.remove(entity, HazardShelter);
  return false;
}

/** `burningAt` null = nothing burns anywhere near. */
function burn(
  ctx: SimContext,
  rules: HazardRules,
  burningAt: BurningAt | null,
  entity: EntityId,
): void {
  const { world, bus, clock } = ctx;
  const now = clock.nowMs;
  const position = world.require(entity, Position);
  const last = world.get(entity, HazardTrace);
  // A root (the web of a crawler) shelters too: nobody burns who cannot act.
  const rooted = isAlive(world, entity) && world.has(entity, Immobile);
  const safe =
    rooted || !isAlive(world, entity) || isEndless(world, entity) || isStillSheltered(ctx, entity);
  const fire =
    safe || !burningAt
      ? null
      : touched(burningAt, last ? { ...position, ...last } : position, position);
  const contact = fire?.hazard ?? null;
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
  // V1: the glow of a flood has a number of its own.
  const glow = fire?.patch === undefined ? undefined : world.get(fire.patch, HazardPatch)?.glow;
  const amount = hazardBurn(maxHp, glow?.hpPctPerS ?? rule.hp_pct_per_s, rules.interval_ms);
  const absorbed = soakOf(ctx, entity, amount);
  const lost = amount - absorbed;
  bus.emit('hazards.burned', {
    entity,
    hazard: contact,
    amount: lost,
    killed: lost >= hp,
    ...(absorbed > 0 ? { absorbed } : {}),
    ...(fire?.patch !== undefined && world.has(fire.patch, Private) ? { private: true } : {}),
  });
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
    const patches = livePatches(ctx);
    const patchesOf = patchesByCharacter(ctx, patches);
    const olderOf = patchesByCharacter(
      ctx,
      patches.filter(({ isNew }) => !isNew),
    );
    const crustsOfEach = crustsByCharacter(ctx.world);
    let zone: string | null = null;
    let grid: HazardGrid | null = null;
    for (const entity of ctx.world.query(Player, Position, InZone, Health)) {
      const { zoneId } = ctx.world.require(entity, InZone);
      if (zoneId !== zone) grid = hazardGridFor(ctx.content, (zone = zoneId));
      // Whoever burned on a patch that is gone has to hear that it is over.
      if (!grid && patches.length === 0 && burningOn(ctx.world, entity) === null) {
        ctx.world.remove(entity, HazardTrace);
        continue;
      }
      const position = ctx.world.require(entity, Position);
      const from = ctx.world.get(entity, HazardTrace) ?? position;
      const mine = patchesOf(entity);
      if (mine.length === 0 && isFarFromGround(grid, from, position)) {
        burn(ctx, rules, null, entity);
        continue;
      }
      // Whoever walked out just before a patch was laid did not walk through it.
      const crusts = crustsOfEach(entity);
      const atEnd = burningIn(ctx, zoneId, mine, crusts);
      const onWay = burningIn(ctx, zoneId, olderOf(entity), crusts);
      const burningAt: BurningAt = (x, z, isEnd) => {
        const at = (isEnd ? atEnd : onWay)(x, z);
        return at && { hazard: at.hazard, ...(at.fire ? { patch: at.fire.entity } : {}) };
      };
      burn(ctx, rules, burningAt, entity);
    }
  },
};

/**
 * V1 `hazards.crusts` (update, order 31 = right after `hazards.burn`): crusts whose time is over are gone, and the one under somebody who
 * stands in the glow begins to melt. In the tick in which one is gone the next one under his feet begins, so nobody burns between two that
 * touch. Whom the ground cannot hurt now (he is held, away or has just arrived) uses up none.
 */
export const crustsSystem: SystemDef = {
  id: HAZARDS_SYSTEMS.crusts,
  phase: 'update',
  order: 31,
  run(ctx) {
    const { world, content } = ctx;
    if (world.query(HazardCrust).length === 0) return;
    endCrusts(ctx);
    const glows = livePatches(ctx).filter(({ entity }) => world.require(entity, HazardPatch).glow);
    if (glows.length === 0) return;
    const graceM = content.balance.marks?.grace_m ?? 0;
    for (const entity of world.query(Player, Position, InZone, Health)) {
      const { x, z } = world.require(entity, Position);
      const { zoneId } = world.require(entity, InZone);
      for (const { entity: patch, mark, zoneId: where } of patchesFor(ctx, glows, entity)) {
        const { source, untilMs, glow } = world.require(patch, HazardPatch);
        if (where !== zoneId || !glow || !insideMark(mark, x, z, 0)) continue;
        if (!isAlive(world, entity) || world.has(entity, Immobile) || isSheltered(ctx, entity)) {
          continue;
        }
        const crust = carrierOf(crustsOf(world, source), x, z, graceM);
        if (!crust || crust.carriesSinceMs !== undefined) continue;
        beginToMelt(ctx, crust, { glowEndsMs: untilMs, carriesMs: glow.carriesMs });
      }
    }
  },
};
