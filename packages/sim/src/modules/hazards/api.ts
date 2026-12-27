import { burnsAt, type Crust, type GroundFire, type PlacedMark } from '@ronnage/shared';
import type { EntityId, SimContext, World } from '../../core';
import { mayMeet } from '../aoi';
import { Player, Private } from '../presence';
import { hazardAt, hazardGridFor, InZone, Position } from '../spatial';
import { crustsFor } from './crusts';
import { type FloodBurn, HazardPatch, HazardShelter, HazardTrace } from './components';

/** Own movement that ends the shelter (m). */
const SHELTER_LEAVE_M = 0.5;

/** The hazard a character burns on now (`hazard_state` after every `self`), null = none. */
export function burningOn(world: World, entity: EntityId): string | null {
  return (world.exists(entity) && world.get(entity, HazardTrace)?.hazard) || null;
}

/** Shelters an entity from where it stands now; see `ShelterPayload`. No-op without `balance.hazards`. */
export function shelter(ctx: SimContext, entity: EntityId, away: boolean): void {
  const { world, clock, content } = ctx;
  const rules = content.balance.hazards;
  const position = world.exists(entity) ? world.get(entity, Position) : undefined;
  if (!rules || !position) return;
  world.add(entity, HazardShelter, {
    away,
    x: position.x,
    z: position.z,
    untilMs: clock.nowMs + rules.grace_s * 1000,
  });
}

/** Nobody is hurt by ground or marks who is away or has just appeared somewhere (`HazardShelter`). */
export function isSheltered({ world, clock }: SimContext, entity: EntityId): boolean {
  const shelter = world.exists(entity) ? world.get(entity, HazardShelter) : undefined;
  if (!shelter) return false;
  if (shelter.away) return true;
  const { x, z } = world.require(entity, Position);
  const moved = Math.hypot(x - shelter.x, z - shelter.z) > SHELTER_LEAVE_M;
  return !moved && clock.nowMs < shelter.untilMs;
}

/**
 * R2.1: whoever fights is there and sees the marks. Without it a player who stands and strikes would be safe from all of them for
 * `grace_s` after every short loss of the connection.
 */
export function shelterFights(world: World, entity: EntityId): void {
  const shelter = world.exists(entity) ? world.get(entity, HazardShelter) : undefined;
  if (!shelter || shelter.away || shelter.fights) return;
  world.add(entity, HazardShelter, { ...shelter, fights: true });
}

/** R2.1: `isSheltered` for marks: nobody who fights again. */
export function isShelteredFromMarks(ctx: SimContext, entity: EntityId): boolean {
  return isSheltered(ctx, entity) && ctx.world.get(entity, HazardShelter)?.fights !== true;
}

/** R2.1: what `addPatch` lays: a hazard of `balance.hazards.grounds` in the shape of a mark, for `ms`. */
export interface PatchSpec extends PlacedMark {
  zoneId: string;
  hazard: string;
  ms: number;
  source: EntityId;
  skillId: string;
  /** V1: it is the glow of a flood. */
  glow?: FloodBurn;
}

/** R2.1 (ADR 0088): burning ground for a while; null (nothing laid) for a hazard the content does not know. */
export function addPatch(ctx: SimContext, spec: PatchSpec): EntityId | null {
  const { world, clock, content } = ctx;
  if (!Object.hasOwn(content.balance.hazards?.grounds ?? {}, spec.hazard)) return null;
  const { shape, x, z, heading, zoneId, hazard, source, skillId, ms, glow } = spec;
  const patch = world.createEntity();
  world.add(patch, Position, { x, z, heading });
  world.add(patch, InZone, { zoneId });
  const owners = world.exists(source) ? world.get(source, Private) : undefined;
  if (owners) world.add(patch, Private, owners);
  world.add(patch, HazardPatch, {
    shape,
    heading,
    hazard,
    source,
    skillId,
    fromMs: clock.nowMs,
    untilMs: clock.nowMs + ms,
    ...(glow ? { glow } : {}),
  });
  return patch;
}

/** R2.1: takes away every patch whose time is over (`marks.patches`). */
export function endPatches({ world, bus, clock }: SimContext): void {
  for (const patch of world.query(HazardPatch)) {
    if (clock.nowMs < world.require(patch, HazardPatch).untilMs) continue;
    bus.emit('hazards.patch_ended', { patch });
    world.destroyEntity(patch);
  }
}

/** R2.4: takes away every patch `source` has laid. */
export function endPatchesOf({ world, bus }: SimContext, source: EntityId): void {
  for (const patch of world.query(HazardPatch)) {
    if (world.require(patch, HazardPatch).source !== source) continue;
    bus.emit('hazards.patch_ended', { patch });
    world.destroyEntity(patch);
  }
}

/** @internal A patch as `burnsAt` takes it. */
export interface LivePatch extends GroundFire {
  entity: EntityId;
  zoneId: string;
  /** Laid in this tick, after everybody had moved. */
  isNew: boolean;
}

/** @internal Every patch that burns now. */
export function livePatches({ world, clock }: SimContext): LivePatch[] {
  return world.query(HazardPatch, Position, InZone).flatMap((entity) => {
    const { hazard, shape, heading, fromMs, untilMs } = world.require(entity, HazardPatch);
    if (clock.nowMs >= untilMs) return [];
    const { x, z } = world.require(entity, Position);
    const { zoneId } = world.require(entity, InZone);
    return [
      { entity, hazard, zoneId, mark: { shape, heading, x, z }, isNew: fromMs === clock.nowMs },
    ];
  });
}

/**
 * @internal V1: does it burn at (x, z) of this zone, and what? The ground of the map, `patches` and `crusts` in one answer (`burnsAt` of
 * @ronnage/shared): what only touches the edge of a patch does not burn, whoever touches the edge of a crust is on it.
 */
export function burningAt(
  { content }: SimContext,
  zoneId: string,
  patches: readonly LivePatch[],
  crusts: readonly Crust[],
): (x: number, z: number) => { hazard: string; fire: LivePatch | null } | null {
  const grid = hazardGridFor(content, zoneId);
  const ground = {
    mapAt: (x: number, z: number) => (grid ? hazardAt(grid, x, z) : null),
    fires: patches.filter((patch) => patch.zoneId === zoneId),
    crusts,
    graceM: content.balance.marks?.grace_m ?? 0,
  };
  return (x, z) => burnsAt(ground, x, z);
}

/** @internal R2.4: of `patches` those that burn for `entity`: not the private ones of somebody else. */
export const patchesFor = (
  { world }: SimContext,
  patches: readonly LivePatch[],
  entity: EntityId,
): LivePatch[] => patches.filter((patch) => mayMeet(world, entity, patch.entity));

/**
 * @internal R2.4: `patchesFor` for everybody of a tick. Hardly anybody has a fight of his own, so all the others share one list and
 * nobody asks `mayMeet` for every pair of a character and a patch. V1: whose a patch is, is read here and not when somebody asks: whoever
 * burns to death ends his fight in the middle of the tick, and a patch that is gone would belong to nobody, so to everybody.
 */
export function patchesByCharacter(
  ctx: SimContext,
  patches: readonly LivePatch[],
): (entity: EntityId) => readonly LivePatch[] {
  const { world } = ctx;
  const ownersOf = new Map(
    patches.map(({ entity }) => [entity, world.get(entity, Private)?.characterIds]),
  );
  const open = patches.filter(({ entity }) => !ownersOf.get(entity));
  if (open.length === patches.length) return () => open;
  const owners = new Set([...ownersOf.values()].flatMap((ids) => ids ?? []));
  return (entity) => {
    const characterId = world.get(entity, Player)?.characterId;
    if (characterId === undefined || !owners.has(characterId)) return open;
    return patches.filter(
      (patch) =>
        world.exists(patch.entity) && (ownersOf.get(patch.entity)?.includes(characterId) ?? true),
    );
  };
}

/** R2.1: asks for one moment whether ground hurts `entity`, by the map or by a patch. */
export function hurtingGroundIn(
  ctx: SimContext,
  zoneId: string,
  entity: EntityId,
): (x: number, z: number) => boolean {
  const patches = patchesFor(ctx, livePatches(ctx), entity);
  const at = burningAt(ctx, zoneId, patches, crustsFor(ctx.world, entity));
  return (x, z) => at(x, z) !== null;
}

/**
 * V1: `hurtingGroundIn` for somebody who has to go somewhere and be safe there at `atMs`, null = he has no crust, ask the other one. A crust
 * counts only as it is drawn, without the mercy at its edge nobody sees, and only while it lies there: one that has melted by then is no way
 * out, though it still carries now.
 */
export function hurtingGroundBy(
  ctx: SimContext,
  zoneId: string,
  entity: EntityId,
  atMs: number,
): ((x: number, z: number) => boolean) | null {
  const { world, content } = ctx;
  const crusts = crustsFor(world, entity);
  if (crusts.length === 0) return null;
  const graceM = content.balance.marks?.grace_m ?? 0;
  const drawn = crusts.map((crust) => ({ ...crust, r: crust.r - graceM }));
  const patches = patchesFor(ctx, livePatches(ctx), entity);
  const now = burningAt(ctx, zoneId, patches, drawn);
  const then = burningAt(
    ctx,
    zoneId,
    patches.filter(({ entity: patch }) => world.require(patch, HazardPatch).untilMs > atMs),
    drawn.filter(({ untilMs }) => untilMs >= atMs),
  );
  return (x, z) => now(x, z) !== null || then(x, z) !== null;
}
