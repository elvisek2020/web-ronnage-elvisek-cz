import type { ContentBundle } from '@ronnage/content-schema';
import type { EntityId, World } from '../../core';
import { mayMeet } from '../aoi';
import { Player } from '../presence';
import { InZone, Position } from '../spatial';
import { Faction, isAlive } from '../vitals';

/** A living player as `ai.think` looks for one. */
export interface Candidate {
  readonly entity: EntityId;
  readonly x: number;
  readonly z: number;
  readonly zoneId: string;
}

/**
 * Alive player-faction entities with a position, ascending by id (computed once per run). Nobody but a player is ever of that
 * faction, so the creatures are not asked.
 */
export function playerCandidates(world: World): Candidate[] {
  const result: Candidate[] = [];
  for (const entity of world.query(Player, Faction, Position, InZone)) {
    if (world.get(entity, Faction)?.id !== 'player' || !isAlive(world, entity)) continue;
    const { x, z } = world.require(entity, Position);
    result.push({ entity, x, z, zoneId: world.require(entity, InZone).zoneId });
  }
  return result;
}

/** Nearest candidate in the zone within `range` (ties: lower id) `mob` may meet, or null. */
export function nearestEnemy(
  world: World,
  mob: EntityId,
  candidates: readonly Candidate[],
  zoneId: string,
  x: number,
  z: number,
  range: number,
): EntityId | null {
  let best: EntityId | null = null;
  let bestD = Number.POSITIVE_INFINITY;
  for (const c of candidates) {
    const dx = c.x - x;
    // Too far by one side alone, as nearly everybody is: no distance is shorter than its side, rounded or not.
    if (dx > range || dx < -range) continue;
    const dz = c.z - z;
    if (dz > range || dz < -range) continue;
    if (c.zoneId !== zoneId) continue;
    const d = Math.sqrt(dx * dx + dz * dz);
    if (d <= range && d < bestD && mayMeet(world, mob, c.entity)) {
      best = c.entity;
      bestD = d;
    }
  }
  return best;
}

/** Is a living player within the radius of cells around this place? */
export type IsAwakeAt = (zoneId: string, x: number, z: number) => boolean;

/**
 * M6.2 (§7.2): the cells (`cellSize`, those of `balance.aoi`) within `radius` cells (Chebyshev) of one that holds a living player, for one
 * think run. Every player marks the cells around him once; before, every creature looked for players in all the cells around itself.
 */
export function awakeAround(
  { zones }: Pick<ContentBundle, 'zones'>,
  candidates: readonly Candidate[],
  cellSize: number,
  radius: number,
): IsAwakeAt {
  const grids = new Map<string, { cols: number; rows: number; cells: Uint8Array }>();
  const gridOf = (zoneId: string) => {
    let grid = grids.get(zoneId);
    if (grid) return grid;
    const size = Object.hasOwn(zones, zoneId) ? zones[zoneId]?.size : undefined;
    const cols = Math.ceil((size?.width ?? 0) / cellSize);
    const rows = Math.ceil((size?.depth ?? 0) / cellSize);
    grid = { cols, rows, cells: new Uint8Array(cols * rows) };
    grids.set(zoneId, grid);
    for (const c of candidates) {
      if (c.zoneId !== zoneId) continue;
      const col = Math.floor(c.x / cellSize);
      const row = Math.floor(c.z / cellSize);
      const from = Math.max(0, col - radius);
      const to = Math.min(cols - 1, col + radius);
      if (from > to) continue;
      for (let r = Math.max(0, row - radius); r <= Math.min(rows - 1, row + radius); r++) {
        for (let cell = r * cols + from; cell <= r * cols + to; cell++) grid.cells[cell] = 1;
      }
    }
    return grid;
  };
  return (zoneId, x, z) => {
    const { cols, rows, cells } = gridOf(zoneId);
    const col = Math.floor(x / cellSize);
    const row = Math.floor(z / cellSize);
    if (col >= 0 && row >= 0 && col < cols && row < rows) return cells[row * cols + col] === 1;
    // Beyond the edge of its zone nothing is marked.
    return candidates.some(
      (c) =>
        c.zoneId === zoneId &&
        Math.abs(Math.floor(c.x / cellSize) - col) <= radius &&
        Math.abs(Math.floor(c.z / cellSize) - row) <= radius,
    );
  };
}
