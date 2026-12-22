import type { ContentBundle, Mob as MobTemplate } from '@ronnage/content-schema';
import type { EntityId, SimContext, World } from '../../core';
import { navGridFor, nearestWalkable } from '../spatial';
import { Mob } from './components';
import { createMobEntity } from './slots';

/** M5.1: `Mob.slot` of mobs spawned by `spawnMobAt` (no spawn slot, never respawned). */
export const LOOSE_SLOT = -1;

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
  const point = nearestWalkable(grid, options.x, options.z, content.balance.movement.snap_radius_m);
  if (!point) return null;
  const heading = options.heading ?? 0;
  const entity = createMobEntity(ctx, template, options.zoneId, LOOSE_SLOT, point, heading);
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
