/**
 * M4.6 (docs/milestones/M4.6.md §7.3, ADR 0022 §6): lazy access to the zones' collision grids baked
 * into the build (`virtual:ronnage-zone-collision`, RLE runs of `ZoneMap.nav`, see vite.config.ts).
 * The dynamic import keeps the grid in its own chunk, fetched when the player enters the world. The
 * steering prediction (`SteerPredictor`) runs the shared `stepWithCollision` against it, exactly
 * like the server. A zone without a map is fully walkable (`openCollisionGrid`, like the sim).
 * M6.2 (§10.1): the runs travel as base64 varints (`scene-codec.ts`) and every entry names its map
 * (`loadMapCollision`: the world scene fills blocked forest with decorative thicket trees).
 */
import { collisionGridFromRuns, openCollisionGrid, type CollisionGrid } from '@ronnage/shared';
import { unpackRuns, type PackedZoneCollision } from './scene-codec';

/** Shape of one entry of the build module (vite.config.ts `zoneCollisionsOf`). */
export type ZoneCollisionRuns = PackedZoneCollision;

/** The zone fields the loader needs (`welcome.zone`). */
export interface CollisionZone {
  id: string;
  width: number;
  depth: number;
}

type CollisionModule = Readonly<Record<string, ZoneCollisionRuns>>;

let grids: Promise<CollisionModule> | null = null;
/** Decoded grids by map id (a 2048² grid is decoded once per page). */
const decoded = new Map<string, CollisionGrid>();

function gridOfEntry(runs: ZoneCollisionRuns): CollisionGrid {
  const cached = decoded.get(runs.mapId);
  if (cached) return cached;
  const grid = collisionGridFromRuns(
    runs.cols,
    runs.rows,
    runs.cellSize,
    unpackRuns(runs.blockedRuns),
  );
  decoded.set(runs.mapId, grid);
  return grid;
}

/**
 * Grid of a zone from the build module's entries: decoded RLE runs, or a fully walkable grid of
 * the zone's size when the build has no map for it. Pure apart from the per-map decode cache
 * (tested without the virtual module).
 */
export function collisionGridOf(all: CollisionModule, zone: CollisionZone): CollisionGrid {
  const runs = Object.hasOwn(all, zone.id) ? all[zone.id] : undefined;
  if (!runs) return openCollisionGrid(zone.width, zone.depth);
  return gridOfEntry(runs);
}

/** Grid of the map `mapId` (`ZoneScene.id`) from the module's entries, null when none has it. */
export function collisionGridOfMap(all: CollisionModule, mapId: string): CollisionGrid | null {
  for (const runs of Object.values(all)) if (runs.mapId === mapId) return gridOfEntry(runs);
  return null;
}

function loadModule(): Promise<CollisionModule> {
  grids ??= import('virtual:ronnage-zone-collision').then((module) => module.default);
  return grids.catch((error: unknown) => {
    // A failed chunk load (e.g. a deploy replaced the hashed file) is retried next time.
    grids = null;
    throw error;
  });
}

/**
 * The collision grid of `zone` (the module itself is fetched once). A failed chunk load rejects
 * and is retried on the next call; the caller then steers without prediction.
 */
export async function loadZoneCollision(zone: CollisionZone): Promise<CollisionGrid> {
  return collisionGridOf(await loadModule(), zone);
}

/** M4.15: fetches the module ahead of its first use (the grid itself is decoded on demand). */
export async function preloadZoneCollision(): Promise<void> {
  await loadModule();
}

/** M6.2: the collision grid of a map by its id (null when the build has none). */
export async function loadMapCollision(mapId: string): Promise<CollisionGrid | null> {
  return collisionGridOfMap(await loadModule(), mapId);
}
