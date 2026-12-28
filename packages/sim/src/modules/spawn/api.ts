import type { ContentBundle, Mob as MobTemplate } from '@ronnage/content-schema';
import type { EntityId, SimContext, World } from '../../core';
import { navGridFor, nearestWalkable } from '../spatial';
import { Mob } from './components';
import { createMobEntity, livingMobOf, type OwnStrength } from './slots';
import { isRareComing, LOOSE_SLOT, spawnStateOf } from './state';

/** Content template of a mob entity, or undefined for non-mobs / unknown templates. */
export function mobTemplateOf(
  world: World,
  content: ContentBundle,
  entity: EntityId,
): MobTemplate | undefined {
  const mob = world.exists(entity) ? world.get(entity, Mob) : undefined;
  if (!mob || !Object.hasOwn(content.mobs, mob.templateId)) return undefined;
  return content.mobs[mob.templateId];
}

/** PV1: the level of a creature: its own one, else that of its template; 1 for anything else. */
export function mobLevelOf(world: World, content: ContentBundle, entity: EntityId): number {
  const own = world.exists(entity) ? world.get(entity, Mob)?.level : undefined;
  return own ?? mobTemplateOf(world, content, entity)?.level ?? 1;
}

/** Number of mob entities currently alive or lying as corpses (metrics, invariants). */
export function mobCount(world: World): number {
  return world.query(Mob).length;
}

/** M5.1 (docs/milestones/M5.1.md §6.2): options of `spawnMobAt`. */
export interface SpawnMobAtOptions {
  /** Mob template id (must exist in `content.mobs`, else the call throws like broken content). */
  templateId: string;
  zoneId: string;
  /** Wanted position; snapped to the nearest walkable cell within `balance.movement.snap_radius_m`. */
  x: number;
  z: number;
  /** Default: 0. */
  heading?: number;
  /** P4: exactly there, also on closed ground: it is `Planted` and needs none to walk on. */
  exact?: true;
  /** PV1: another level and other numbers than those of the template; what is not named stays. */
  own?: OwnStrength;
}

/**
 * M5.1 (docs/milestones/M5.1.md §6.2): spawns ONE mob outside the spawn slots (invasions): the same
 * components as a slot mob (Mob with `slot: -1` and home = the spawn point, Position, InZone,
 * Health, CombatStats, Faction, CombatClock, MoveSpeed), then `spawn.mob_spawned` with `slot: -1`.
 * Never respawns; after its death the corpse is removed after `balance.spawn.corpse_s` like slot
 * corpses (`spawn.mob_removed`). Returns the entity, or null when no walkable cell is near (within
 * `balance.movement.snap_radius_m`). Draws nothing from `ctx.rng` (the `ai` Brain of the new mob
 * does, like for every spawned mob). Throws for an unknown template or zone (broken content).
 */
export function spawnMobAt(ctx: SimContext, options: SpawnMobAtOptions): EntityId | null {
  const { content } = ctx;
  const template = Object.hasOwn(content.mobs, options.templateId)
    ? content.mobs[options.templateId]
    : undefined;
  if (!template) throw new Error(`spawn: unknown mob "${options.templateId}"`);
  const grid = navGridFor(content, options.zoneId);
  const { x, z, exact, own } = options;
  const point = exact
    ? { x, z }
    : nearestWalkable(grid, x, z, content.balance.movement.snap_radius_m);
  if (!point) return null;
  const heading = options.heading ?? 0;
  const entity = createMobEntity(ctx, template, options.zoneId, LOOSE_SLOT, point, heading, own);
  ctx.bus.emit('spawn.mob_spawned', {
    entity,
    templateId: template.id,
    slot: LOOSE_SLOT,
    x: point.x,
    z: point.z,
    heading,
  });
  return entity;
}

/**
 * M5.1: removes a living or dead mob now (`spawn.mob_removed`, then `world.destroyEntity`); a slot
 * mob's slot respawns as after any destroy, a loose corpse is forgotten. Returns false for non-mobs
 * / unknown entities.
 */
export function removeMob(ctx: SimContext, entity: EntityId): boolean {
  const { world, bus } = ctx;
  const mob = world.exists(entity) ? world.get(entity, Mob) : undefined;
  if (!mob) return false;
  bus.emit('spawn.mob_removed', { entity, templateId: mob.templateId });
  world.destroyEntity(entity);
  return true;
}

/**
 * M4.13 (ADR 0046): a strong mob (`rank: rare` or `ai.leash_reset`): gives up at its leash and heals, and stands alone
 * (`callRare`).
 */
export function isStrongMob(template: MobTemplate): boolean {
  return template.rank === 'rare' || template.ai.leash_reset === true;
}

/**
 * R2.2: whom a creature stands by, for a call to arms and for a skill that helps its people: everybody of its band
 * (`ai.pack_call.band`), without one its own template.
 */
export function isSameBand(a: MobTemplate, b: MobTemplate): boolean {
  const [own, other] = [a.ai.pack_call?.band, b.ai.pack_call?.band];
  return own === undefined ? a.id === b.id : own === other;
}

/**
 * M4.18 (docs/milestones/M4.18.md §4): brings `templateId` to its ground, `balance.spawn.rare_arrival_s` from now (or at the
 * slot's own respawn, whichever is sooner), once; afterwards the slot is its old self. `ground` = the spawn entries of
 * that ground (`rareGroundsOf`). It comes where the mob `victim` has just died; on a ground with a strong mob of its own
 * only into the slot that has it as `rare`, so two strong mobs never stand side by side. False (nothing happens) for a mob
 * without a slot, while no such slot is empty or a strong mob lives there, for an unknown template, and while such a mob
 * lives in the zone or was called already, and for the victim of a slot with a phase of the tide.
 */
export function callRare(
  ctx: SimContext,
  victim: EntityId,
  templateId: string,
  ground: readonly number[],
): boolean {
  const { world, content, clock } = ctx;
  const mob = world.exists(victim) ? world.get(victim, Mob) : undefined;
  const { slots } = spawnStateOf(world);
  const own = mob && mob.slot >= 0 ? slots[mob.slot] : undefined;
  // P3: a slot that follows the tide brings its own creature, once a tide.
  if (!own || own.phase !== null || !Object.hasOwn(content.mobs, templateId)) return false;
  const { zoneId } = own;
  const isStrong = (id: string | null) => {
    const template = id !== null && Object.hasOwn(content.mobs, id) ? content.mobs[id] : undefined;
    return template !== undefined && isStrongMob(template);
  };
  const places = slots.filter((slot) => slot.zoneId === zoneId && ground.includes(slot.spawnIndex));
  if (places.some((slot) => slot.entity !== null && isStrong(slot.templateId))) return false;
  const slot = places.some(({ mobId }) => isStrong(mobId))
    ? places.find(({ rare, entity }) => rare?.mobId === templateId && entity === null)
    : own;
  if (!slot || slot.entity !== null) return false;
  if (isRareComing(world, zoneId, templateId)) return false;
  if (livingMobOf(world, zoneId, templateId) !== null) return false;
  const arrivalMs = (content.balance.spawn.rare_arrival_s ?? 0) * 1000;
  slot.nextMobId = templateId;
  slot.respawnAtMs = Math.min(slot.respawnAtMs ?? Infinity, clock.nowMs + arrivalMs);
  return true;
}

/** M4.18: index of a mob's entry in `zone.spawns`, null for a mob without a slot. */
export function spawnIndexOf(world: World, entity: EntityId): number | null {
  const slot = world.exists(entity) ? world.get(entity, Mob)?.slot : undefined;
  return slot === undefined ? null : (spawnStateOf(world).slots[slot]?.spawnIndex ?? null);
}

/** R2.3: the slots of a zone whose creatures belong to a band (`ai.pack_call.band`), ascending. */
export function slotsOfBand(
  { world, content }: Pick<SimContext, 'world' | 'content'>,
  zoneId: string,
  band: string,
): number[] {
  return spawnStateOf(world).slots.flatMap(({ index, zoneId: zone, mobId }) =>
    zone === zoneId && content.mobs[mobId]?.ai.pack_call?.band === band ? [index] : [],
  );
}

/**
 * R2.3: these slots, and no others, bring nobody from now on. Who lives stays; whoever falls comes back once the slot is let
 * go again (its time runs on meanwhile). Draws no random number. One caller: the aftermaths of `events`.
 */
export function holdRespawns(world: World, slots: ReadonlySet<number>): void {
  spawnStateOf(world).heldSlots = slots;
}
