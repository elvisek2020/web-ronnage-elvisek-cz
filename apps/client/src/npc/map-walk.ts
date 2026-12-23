import type { NpcGuideEntry } from '@ronnage/content-schema';
import type { CollisionGrid } from '@ronnage/shared';
import type { GroundPoint } from './contracts';

/** A click on the map this close to a person means the person (metres). */
export const PERSON_HIT_M = 1.5;
/** How far in front of a person the character stops (well inside the talk range). */
export const IN_FRONT_M = 1.8;
/** How far around a blocked point free ground is looked for (metres). */
export const AROUND_M = 16;
/** Free ground smaller than this many cells is a pocket (the inside of a ruin), nobody gets there. */
const POCKET_CELLS = 600;
const DIRECTIONS = 24;
/** The directions within 60° of the way the character comes from. */
const NEAR_SIDE = 9;

/**
 * M6.1: where a click on the minimap or the atlas walks to. „Ukázat na mapě“ puts the goal exactly under the pointer, but
 * the middle of a person, a waystone or a ruin is no place to stand on: the server would refuse the walk. So the
 * character stops in front of a person and beside anything solid, on the side it comes from. A point with nothing
 * free around it (a mountain) stays as it is and the server answers.
 */
export function mapWalkPoint(
  point: GroundPoint,
  people: readonly NpcGuideEntry[],
  grid: CollisionGrid | null,
  from: GroundPoint | null,
): GroundPoint {
  const person = people.find(({ x, z }) => Math.hypot(point.x - x, point.z - z) <= PERSON_HIT_M);
  if (person) {
    return {
      x: person.x + Math.sin(person.heading) * IN_FRONT_M,
      z: person.z + Math.cos(person.heading) * IN_FRONT_M,
    };
  }
  if (!grid || isFree(grid, point)) return point;
  const towards = from ? Math.atan2(from.x - point.x, from.z - point.z) : 0;
  // First the side the character comes from, then all around; the nearest free place of each.
  for (const directions of [NEAR_SIDE, DIRECTIONS]) {
    for (let radius = grid.cellSize; radius <= AROUND_M; radius += grid.cellSize) {
      for (let step = 0; step < directions; step++) {
        // 0, +1, −1, +2, … steps away from that side.
        const turn = (step % 2 === 0 ? -1 : 1) * Math.ceil(step / 2);
        const angle = towards + (turn * 2 * Math.PI) / DIRECTIONS;
        const at = { x: point.x + Math.sin(angle) * radius, z: point.z + Math.cos(angle) * radius };
        if (isFree(grid, at) && isOpen(grid, at)) return at;
      }
    }
  }
  return point;
}

const cellOf = (grid: CollisionGrid, at: GroundPoint): number => {
  const col = Math.floor(at.x / grid.cellSize);
  const row = Math.floor(at.z / grid.cellSize);
  const inside = col >= 0 && row >= 0 && col < grid.cols && row < grid.rows;
  return inside ? row * grid.cols + col : -1;
};

const isFree = (grid: CollisionGrid, at: GroundPoint): boolean => {
  const cell = cellOf(grid, at);
  return cell >= 0 && grid.blocked[cell] === 0;
};

/** Free ground goes on around `at` (a small flood). */
function isOpen(grid: CollisionGrid, at: GroundPoint): boolean {
  const queue = [cellOf(grid, at)];
  const seen = new Set(queue);
  for (let cell = queue.pop(); cell !== undefined; cell = queue.pop()) {
    if (seen.size >= POCKET_CELLS) return true;
    const col = cell % grid.cols;
    for (const [next, inside] of [
      [cell - 1, col > 0],
      [cell + 1, col < grid.cols - 1],
      [cell - grid.cols, true],
      [cell + grid.cols, true],
    ] as const) {
      if (!inside || grid.blocked[next] !== 0 || seen.has(next)) continue;
      seen.add(next);
      queue.push(next);
    }
  }
  return false;
}
