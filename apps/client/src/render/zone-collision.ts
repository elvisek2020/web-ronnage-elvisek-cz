/**
 * M4.6 (docs/milestones/M4.6.md §7.3, ADR 0022 §6): lazy access to the zones' collision grids baked
 * into the build (`virtual:ronnage-zone-collision`, RLE runs of `ZoneMap.nav`, see vite.config.ts).
 * The dynamic import keeps the grid in its own chunk, fetched when the player enters the world. The
 * steering prediction (`SteerPredictor`) runs the shared `stepWithCollision` against it, exactly
 * like the server. A zone without a map is fully walkable (`openCollisionGrid`, like the sim).
 */
import { collisionGridFromRuns, openCollisionGrid, type CollisionGrid } from '@ronnage/shared';

/** Shape of one entry of the build module (vite.config.ts `ZoneCollision`). */
export interface ZoneCollisionRuns {
  cols: number;
  rows: number;
  cellSize: number;
  blockedRuns: readonly number[];
}

/** The zone fields the loader needs (`welcome.zone`). */
export interface CollisionZone {
  id: string;
  width: number;
  depth: number;
}

type CollisionModule = Readonly<Record<string, ZoneCollisionRuns>>;

let grids: Promise<CollisionModule> | null = null;

/**
 * Grid of a zone from the build module's entries: decoded RLE runs, or a fully walkable grid of
 * the zone's size when the build has no map for it. Pure (tested without the virtual module).
 */
export function collisionGridOf(all: CollisionModule, zone: CollisionZone): CollisionGrid {
  const runs = Object.hasOwn(all, zone.id) ? all[zone.id] : undefined;
  if (!runs) return openCollisionGrid(zone.width, zone.depth);
  return collisionGridFromRuns(runs.cols, runs.rows, runs.cellSize, runs.blockedRuns);
}

/**
 * The collision grid of `zone` (decoded once per call; the module itself is fetched once). A failed
 * chunk load rejects and is retried on the next call; the caller then steers without prediction.
 */
export async function loadZoneCollision(zone: CollisionZone): Promise<CollisionGrid> {
  grids ??= import('virtual:ronnage-zone-collision').then((module) => module.default);
  try {
    return collisionGridOf(await grids, zone);
  } catch (error) {
    // A failed chunk load (e.g. a deploy replaced the hashed file) is retried next time.
    grids = null;
    throw error;
  }
}
