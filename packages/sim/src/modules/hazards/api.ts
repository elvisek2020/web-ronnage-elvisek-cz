import { insideMark, type PlacedMark } from '@ronnage/shared';
import type { EntityId, SimContext, World } from '../../core';
import { mayMeet } from '../aoi';
import { Player, Private } from '../presence';
import { hazardAt, hazardGridFor, InZone, Position } from '../spatial';
import { HazardPatch, HazardShelter, HazardTrace } from './components';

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
}

/** R2.1 (ADR 0088): burning ground for a while; null (nothing laid) for a hazard the content does not know. */
export function addPatch(ctx: SimContext, spec: PatchSpec): EntityId | null {
  const { world, clock, content } = ctx;
  if (!Object.hasOwn(content.balance.hazards?.grounds ?? {}, spec.hazard)) return null;
  const { shape, x, z, heading, zoneId, hazard, source, skillId, ms } = spec;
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

/** @internal A patch as `insideMark` takes it. */
export interface LivePatch {
  entity: EntityId;
  hazard: string;
  zoneId: string;
  mark: PlacedMark;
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

/** @internal The patch at (x, z), of `patches` in this zone: what only touches the edge does not burn, as with marks. */
export function patchAt(
  { content }: SimContext,
  patches: readonly LivePatch[],
  zoneId: string,
  x: number,
  z: number,
): LivePatch | null {
  const graceM = content.balance.marks?.grace_m ?? 0;
  return patches.find((p) => p.zoneId === zoneId && insideMark(p.mark, x, z, graceM)) ?? null;
}

/** @internal R2.4: of `patches` those that burn for `entity`: not the private ones of somebody else. */
export const patchesFor = (
  { world }: SimContext,
  patches: readonly LivePatch[],
  entity: EntityId,
): LivePatch[] => patches.filter((patch) => mayMeet(world, entity, patch.entity));

/**
 * @internal R2.4: `patchesFor` for everybody of a tick. Hardly anybody has a fight of his own, so all the others share one list and
 * nobody asks `mayMeet` for every pair of a character and a patch.
 */
export function patchesByCharacter(
  ctx: SimContext,
  patches: readonly LivePatch[],
): (entity: EntityId) => readonly LivePatch[] {
  const { world } = ctx;
  const open = patches.filter((patch) => !world.has(patch.entity, Private));
  if (open.length === patches.length) return () => open;
  const owners = new Set(
    patches.flatMap((patch) => world.get(patch.entity, Private)?.characterIds ?? []),
  );
  return (entity) => {
    const characterId = world.get(entity, Player)?.characterId;
    const isOwner = characterId !== undefined && owners.has(characterId);
    return isOwner ? patchesFor(ctx, patches, entity) : open;
  };
}

/** R2.1: asks for one moment whether ground hurts `entity`, by the map or by a patch. */
export function hurtingGroundIn(
  ctx: SimContext,
  zoneId: string,
  entity: EntityId,
): (x: number, z: number) => boolean {
  const grid = hazardGridFor(ctx.content, zoneId);
  const patches = patchesFor(ctx, livePatches(ctx), entity);
  return (x, z) =>
    (grid !== null && hazardAt(grid, x, z) !== null) ||
    patchAt(ctx, patches, zoneId, x, z) !== null;
}
