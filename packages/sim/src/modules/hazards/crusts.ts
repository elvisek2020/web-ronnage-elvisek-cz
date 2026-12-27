/**
 * V1 (ADR 0096, docs/milestones/V1.md): the crusts of a private fight: laid by a blow, held through a flood, melted under whoever stands on them.
 * All arithmetic is in crusts.ts of @ronnage/shared, here is only what lies where, whose it is and for how long.
 */
import type { CrustRules } from '@ronnage/content-schema';
import {
  type Crust,
  crustGoneAtMs,
  crustsLostTo,
  type FloodTimes,
  type LaidCrust,
} from '@ronnage/shared';
import type { EntityId, SimContext, World } from '../../core';
import { Player, Private } from '../presence';
import { InZone, Position } from '../spatial';
import { HazardCrust, HazardPatch } from './components';

function laidAt(world: World, id: EntityId): LaidCrust {
  const { r, fromMs, untilMs, carries, clod } = world.require(id, HazardCrust);
  const { x, z } = world.require(id, Position);
  return {
    ...{ id, x, z, r, untilMs, laidMs: fromMs },
    ...(carries ? { carriesSinceMs: carries.sinceMs } : {}),
    ...(clod ? { clod } : {}),
  };
}

/** Every crust the blows of `source` left, ascending: those its flood spares. */
export const crustsOf = (world: World, source: EntityId): LaidCrust[] =>
  world
    .query(HazardCrust)
    .filter((id) => world.require(id, HazardCrust).source === source)
    .map((id) => laidAt(world, id));

const NONE: readonly LaidCrust[] = [];

/**
 * The crusts nobody burns on, by character, for everybody of a tick at once: hardly anybody has one. Places and owners are read here and not
 * when somebody asks: whoever burns to death ends his fight in the middle of the tick, and with it his crusts are gone.
 */
export function crustsByCharacter(world: World): (entity: EntityId) => readonly LaidCrust[] {
  const all = world.query(HazardCrust);
  if (all.length === 0) return () => NONE;
  const open: LaidCrust[] = [];
  const own = new Map<string, LaidCrust[]>();
  for (const id of all) {
    const crust = laidAt(world, id);
    const owners = world.get(id, Private)?.characterIds;
    if (!owners) open.push(crust);
    for (const owner of new Set(owners)) own.set(owner, [...(own.get(owner) ?? []), crust]);
  }
  return (entity) => {
    const characterId = world.get(entity, Player)?.characterId;
    const mine = characterId === undefined ? undefined : own.get(characterId);
    if (!mine) return open;
    return [...open, ...mine].filter(({ id }) => world.exists(id)).sort((a, b) => a.id - b.id);
  };
}

/** The crusts `entity` does not burn on. */
export const crustsFor = (world: World, entity: EntityId): readonly LaidCrust[] =>
  crustsByCharacter(world)(entity);

function end(ctx: SimContext, crust: EntityId, result: 'over' | 'cancelled'): void {
  ctx.bus.emit('hazards.crust_ended', { crust, result });
  ctx.world.destroyEntity(crust);
}

/** What is new about a crust; nobody is told when nothing is. */
function write({ world, bus }: SimContext, crust: EntityId, changes: Partial<HazardCrust>): void {
  const old = world.require(crust, HazardCrust);
  const now = { ...old, ...changes };
  if (now.untilMs === old.untilMs && now.carries === old.carries) return;
  world.add(crust, HazardCrust, now);
  bus.emit('hazards.crust_changed', { crust });
}

/** The flood of `source` that glows now, null without one. */
function glowOf({ world, clock }: SimContext, source: EntityId): FloodTimes | null {
  for (const id of world.query(HazardPatch)) {
    const patch = world.require(id, HazardPatch);
    if (patch.source !== source || !patch.glow || clock.nowMs >= patch.untilMs) continue;
    return { glowEndsMs: patch.untilMs, carriesMs: patch.glow.carriesMs };
  }
  return null;
}

/** Tells every crust of `source` how long it lies there, now that `flood` is announced or glows (null = no more). */
function reckon(ctx: SimContext, source: EntityId, flood: FloodTimes | null): void {
  const { world } = ctx;
  for (const { id } of crustsOf(world, source)) {
    const { carries, crumblesMs } = world.require(id, HazardCrust);
    if (carries) continue;
    write(ctx, id, { untilMs: crustGoneAtMs({ untilMs: crumblesMs }, flood) });
  }
}

/** What `layCrust` lays: `ground.hardens` of the skill in milliseconds and its spot (`crustSpotOf`). */
export interface CrustSpec extends Crust {
  zoneId: string;
  source: EntityId;
  skillId: string;
  ms: number;
}

function lay({ world, clock }: SimContext, spec: CrustSpec, clod?: true): EntityId {
  const { source, skillId, zoneId, x, z, r, ms } = spec;
  const crust = world.createEntity();
  world.add(crust, Position, { x, z, heading: 0 });
  world.add(crust, InZone, { zoneId });
  const owners = world.exists(source) ? world.get(source, Private) : undefined;
  if (owners) world.add(crust, Private, owners);
  const untilMs = clock.nowMs + ms;
  world.add(crust, HazardCrust, {
    ...{ r, source, skillId, fromMs: clock.nowMs, crumblesMs: untilMs, untilMs },
    ...(clod ? { clod } : {}),
  });
  return crust;
}

/** V1: a blow has struck: its crust lies there at once. What it struck again breaks, and of too many the oldest crumbles. */
export function layCrust(
  ctx: SimContext,
  spec: CrustSpec,
  most: number,
  rules: CrustRules,
): EntityId {
  const { broke, crumbled } = crustsLostTo(crustsOf(ctx.world, spec.source), spec, most, rules);
  for (const { id } of broke) end(ctx, id, 'cancelled');
  for (const { id } of crumbled) end(ctx, id, 'over');
  const crust = lay(ctx, spec);
  reckon(ctx, spec.source, glowOf(ctx, spec.source));
  return crust;
}

/**
 * V1: a flood of `source` is announced, or it has just struck: no crust crumbles before it is over. `clods` fall for it and go with it.
 */
export function holdCrusts(
  ctx: SimContext,
  { source, skillId, zoneId }: Pick<CrustSpec, 'source' | 'skillId' | 'zoneId'>,
  flood: FloodTimes,
  clods: readonly Crust[] = [],
): void {
  for (const { x, z, r } of clods) {
    const ms = flood.glowEndsMs - ctx.clock.nowMs;
    lay(ctx, { source, skillId, zoneId, x, z, r, ms }, true);
  }
  reckon(ctx, source, flood);
}

/** V1: the flood that was announced never came: its clods are gone, the others are as old as they are. */
export function releaseCrusts(ctx: SimContext, source: EntityId): void {
  for (const { id, clod } of crustsOf(ctx.world, source)) if (clod) end(ctx, id, 'over');
  reckon(ctx, source, glowOf(ctx, source));
}

/** V1: the fight is over. */
export function endCrustsOf(ctx: SimContext, source: EntityId): void {
  for (const { id } of crustsOf(ctx.world, source)) end(ctx, id, 'cancelled');
}

/** @internal V1: takes away every crust whose time is over. */
export function endCrusts(ctx: SimContext): void {
  const { world, clock } = ctx;
  for (const id of world.query(HazardCrust)) {
    if (clock.nowMs >= world.require(id, HazardCrust).untilMs) end(ctx, id, 'over');
  }
}

/** @internal V1: this crust carries somebody through the glow from now on, also when he steps off. */
export function beginToMelt(ctx: SimContext, crust: LaidCrust, flood: FloodTimes): void {
  const sinceMs = ctx.clock.nowMs;
  write(ctx, crust.id, {
    carries: { sinceMs, ms: flood.carriesMs },
    untilMs: crustGoneAtMs({ ...crust, carriesSinceMs: sinceMs }, flood),
  });
}
