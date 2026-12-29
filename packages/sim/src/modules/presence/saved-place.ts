/**
 * Where a saved character wakes (M2; H1: `balance.movement.saved_place_radius_m`): where it stood, and when a map edit closed that
 * ground, on the nearest open cell beside it. Only a cell in the land of the spawn point counts: nobody wakes on an island to
 * which only a portal leads, behind a wall that has no door. Whoever stood on the land wakes on the land and not on the battlements over it
 * (`map.floors`; the simulation knows where they lie, not how high), unless nothing else is near.
 */
import { createFloorField, type ContentBundle, type Zone } from '@ronnage/content-schema';
import type { Position } from '../spatial';
import { cellAt, isInsideZone, isWalkable, navGridFor, navRegions } from '../spatial';

/** Null = nothing open is near (or the saved place is none): the zone spawn point. */
export function savedPlace(
  content: ContentBundle,
  zone: Zone,
  { x, z, heading }: Position,
): Position | null {
  if (!isInsideZone(zone, x, z)) return null;
  const grid = navGridFor(content, zone.id);
  const facing = Number.isFinite(heading) ? heading : 0;
  if (isWalkable(grid, x, z)) return { x, z, heading: facing };
  const radius = content.balance.movement.saved_place_radius_m ?? 0;
  const spawn = cellAt(grid, zone.spawn_point.x, zone.spawn_point.z);
  if (radius <= 0 || !spawn) return null;
  const regions = navRegions(grid);
  const { cols, rows, cellSize } = grid;
  const land = regions[spawn.row * cols + spawn.col];
  if (land === 0) return null;
  const first = (value: number) => Math.max(0, Math.floor((value - radius) / cellSize));
  const last = (value: number, count: number) =>
    Math.min(count - 1, Math.floor((value + radius) / cellSize));
  const floors = createFloorField(
    zone.map === undefined ? undefined : content.maps[zone.map]?.floors,
  );
  const stoodOnFloor = floors.at(x, z) !== null;
  let best: Position | null = null;
  let nearest = Infinity;
  const farthest = radius * radius;
  // Row by row; the first of equally near cells stays, so everybody wakes at the same one.
  for (let row = first(z); row <= last(z, rows); row++) {
    for (let col = first(x); col <= last(x, cols); col++) {
      if (regions[row * cols + col] !== land) continue;
      const [cx, cz] = [(col + 0.5) * cellSize, (row + 0.5) * cellSize];
      const d2 = (cx - x) * (cx - x) + (cz - z) * (cz - z);
      if (d2 >= farthest) continue;
      // Any place on the land comes before every floor over it.
      const far = !stoodOnFloor && floors.at(cx, cz) !== null ? d2 + farthest : d2;
      if (far >= nearest) continue;
      nearest = far;
      best = { x: cx, z: cz, heading: facing };
    }
  }
  return best;
}
