/**
 * Searches that found nothing. The dearest search is one for a way that is too long: it looks at every cell a way of that
 * length can reach (about 4 000 nodes for a chase), and whoever strikes at a creature across a wall asks for it again every
 * few ticks. The grid never changes and a search is a pure function of it, so the answer of the last time is the answer now.
 * It says how many nodes it took as well: whoever asks pays for them as before (`SearchCredit`, ADR 0008).
 */
import type { GridCell, NavGrid } from '../spatial';
import {
  findPath,
  type PathSearchFailure,
  type PathSearchLimits,
  type PathSearchResult,
} from './pathfinding';

/** By grid, the longest unused first. A repetition comes within ticks: 64 answer as many of them as a thousand would. */
const KEPT = 64;
interface Failure {
  reason: PathSearchFailure;
  expanded: number;
}
const failuresByGrid = new WeakMap<NavGrid, Map<string, Failure>>();

/** @internal `findPath` over ground without a price, with exactly its answers. */
export function findPathOnce(
  grid: NavGrid,
  start: GridCell,
  goal: GridCell,
  limits: Pick<PathSearchLimits, 'maxNodes' | 'maxCost'>,
): PathSearchResult {
  let failures = failuresByGrid.get(grid);
  if (!failures) failuresByGrid.set(grid, (failures = new Map<string, Failure>()));
  const key = `${start.col},${start.row},${goal.col},${goal.row},${limits.maxCost}`;
  const known = failures.get(key);
  if (known) {
    failures.delete(key);
    failures.set(key, known);
    const maxNodes = Math.max(0, Math.floor(limits.maxNodes));
    // Fewer nodes than it takes to know: the search would have been given up before.
    return known.expanded < maxNodes
      ? { ok: false, reason: known.reason, expanded: known.expanded }
      : { ok: false, reason: 'limit', expanded: maxNodes };
  }
  const result = findPath(grid, start, goal, limits);
  // `limit` is no answer, and without a single node there is nothing to save.
  if (!result.ok && result.reason !== 'limit' && result.expanded > 0) {
    if (failures.size >= KEPT) failures.delete(failures.keys().next().value as string);
    failures.set(key, { reason: result.reason, expanded: result.expanded });
  }
  return result;
}
