/**
 * Cross-checks between a zone (content/zones/*.yaml) and its compiled map (M2.md §4.3): size,
 * walkable spawn point / NPCs / mob spawn centres, mob spawn areas that exist and contain walkable
 * cells (M3), and reachability of every mob area. M4.5: every named zone area contains a walkable
 * cell, and the first `town` area contains the spawn point.
 */
import { decodeBlockedRuns, type ZoneMap } from '@ronnage/content-schema';

/** Minimal zone shape needed by the checks (a subset of the zone schema output). */
interface ZoneLike {
  size: { width: number; depth: number };
  spawn_point: { x: number; z: number };
  spawns: readonly ({ center: { x: number; z: number } } | { area: string })[];
  npcs: readonly { position: { x: number; z: number } }[];
  /** M4.5 named areas (`ZoneSchema.areas`, defaulted to [] by the schema). */
  areas?: readonly {
    id: string;
    kind: string;
    rect: { x: number; z: number; width: number; depth: number };
  }[];
}

export interface ZoneMapProblem {
  /** Path inside the zone YAML (for the source line). */
  path: PropertyKey[];
  message: string;
}

export interface DecodedNav {
  cols: number;
  rows: number;
  cellSize: number;
  /** One byte per cell, 1 = blocked. */
  blocked: Uint8Array;
}

/** Maximum distance between `zone.spawn_point` and a `player_spawn` object of the map. */
const SPAWN_MATCH_TOLERANCE_M = 0.5;

export function decodeNav(map: ZoneMap): DecodedNav {
  const { cols, rows, cell_size_m: cellSize, blocked_runs: runs } = map.nav;
  return { cols, rows, cellSize, blocked: decodeBlockedRuns(runs, cols * rows) };
}

/** Cell index of a point (the far edge belongs to the last cell); -1 outside the grid. */
export function cellIndexAt(nav: DecodedNav, x: number, z: number): number {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return -1;
  const width = nav.cols * nav.cellSize;
  const depth = nav.rows * nav.cellSize;
  if (x < 0 || z < 0 || x > width || z > depth) return -1;
  const col = Math.min(nav.cols - 1, Math.floor(x / nav.cellSize));
  const row = Math.min(nav.rows - 1, Math.floor(z / nav.cellSize));
  return row * nav.cols + col;
}

export function isWalkableAt(nav: DecodedNav, x: number, z: number): boolean {
  const index = cellIndexAt(nav, x, z);
  return index >= 0 && nav.blocked[index] === 0;
}

/** 4-neighbour flood fill over walkable cells; returns 1 for every reachable cell. */
export function floodFill(nav: DecodedNav, startIndex: number): Uint8Array {
  const reached = new Uint8Array(nav.cols * nav.rows);
  if (startIndex < 0 || nav.blocked[startIndex] !== 0) return reached;
  const queue = new Int32Array(nav.cols * nav.rows);
  let head = 0;
  let tail = 0;
  queue[tail++] = startIndex;
  reached[startIndex] = 1;
  while (head < tail) {
    const index = queue[head++] as number;
    const col = index % nav.cols;
    const visit = (next: number) => {
      if (reached[next] === 0 && nav.blocked[next] === 0) {
        reached[next] = 1;
        queue[tail++] = next;
      }
    };
    if (col > 0) visit(index - 1);
    if (col < nav.cols - 1) visit(index + 1);
    if (index >= nav.cols) visit(index - nav.cols);
    if (index < nav.cols * (nav.rows - 1)) visit(index + nav.cols);
  }
  return reached;
}

/** Problems of one zone that references `map` (empty = consistent). */
export function checkZoneAgainstMap(zone: ZoneLike, map: ZoneMap): ZoneMapProblem[] {
  const problems: ZoneMapProblem[] = [];
  if (map.width_m !== zone.size.width || map.depth_m !== zone.size.depth) {
    problems.push({
      path: ['size'],
      message: `zone size ${zone.size.width} x ${zone.size.depth} m differs from ${map.id} (${map.width_m} x ${map.depth_m} m)`,
    });
    // The remaining checks assume matching coordinates.
    return problems;
  }

  const nav = decodeNav(map);
  const fmt = (p: { x: number; z: number }) => `(${p.x}, ${p.z})`;
  const { spawn_point: spawn } = zone;
  const spawnWalkable = isWalkableAt(nav, spawn.x, spawn.z);
  if (!spawnWalkable) {
    problems.push({
      path: ['spawn_point'],
      message: `spawn point ${fmt(spawn)} is not walkable in ${map.id}`,
    });
  }
  const matches = map.spawns.some((object) => {
    const dx = object.x - spawn.x;
    const dz = object.z - spawn.z;
    return (
      object.kind === 'player_spawn' && Math.sqrt(dx * dx + dz * dz) <= SPAWN_MATCH_TOLERANCE_M
    );
  });
  if (!matches) {
    problems.push({
      path: ['spawn_point'],
      message: `spawn point ${fmt(spawn)} is not within ${SPAWN_MATCH_TOLERANCE_M} m of a player_spawn object of ${map.id}`,
    });
  }
  zone.npcs.forEach((npc, i) => {
    if (!isWalkableAt(nav, npc.position.x, npc.position.z)) {
      problems.push({
        path: ['npcs', i, 'position'],
        message: `NPC position ${fmt(npc.position)} is not walkable in ${map.id}`,
      });
    }
  });
  zone.spawns.forEach((entry, i) => {
    if ('area' in entry) {
      const area = map.areas.find((candidate) => candidate.name === entry.area);
      if (!area) {
        problems.push({
          path: ['spawns', i, 'area'],
          message: `unknown mob area "${entry.area}" (not in the areas layer of ${map.id})`,
        });
      } else if (!areaHasWalkableCell(nav, area)) {
        problems.push({
          path: ['spawns', i, 'area'],
          message: `mob area "${entry.area}" of ${map.id} has no walkable cell`,
        });
      }
      return;
    }
    if (!isWalkableAt(nav, entry.center.x, entry.center.z)) {
      problems.push({
        path: ['spawns', i, 'center'],
        message: `mob spawn centre ${fmt(entry.center)} is not walkable in ${map.id}`,
      });
    }
  });

  checkNamedAreas(zone, nav, map.id, problems);

  if (spawnWalkable) {
    const reached = floodFill(nav, cellIndexAt(nav, spawn.x, spawn.z));
    for (const area of map.areas) {
      if (!areaReached(nav, reached, area)) {
        problems.push({
          path: ['spawn_point'],
          message: `mob area "${area.name}" of ${map.id} is not reachable from the spawn point (missing bridge or gap?)`,
        });
      }
    }
  }
  return problems;
}

/**
 * M4.5.md §5.6: a named area (banner, map label) must contain walkable ground, and the first
 * `town` area (the compass/map town marker) must contain the spawn point, so a new character
 * starts "in town".
 */
function checkNamedAreas(
  zone: ZoneLike,
  nav: DecodedNav,
  mapId: string,
  problems: ZoneMapProblem[],
): void {
  const areas = zone.areas ?? [];
  areas.forEach((area, i) => {
    if (!areaHasWalkableCell(nav, area.rect)) {
      problems.push({
        path: ['areas', i, 'rect'],
        message: `zone area "${area.id}" has no walkable cell in ${mapId}`,
      });
    }
  });
  const townIndex = areas.findIndex((area) => area.kind === 'town');
  const town = areas[townIndex];
  if (!town) return;
  const { x, z } = zone.spawn_point;
  const { rect } = town;
  if (x < rect.x || x > rect.x + rect.width || z < rect.z || z > rect.z + rect.depth) {
    problems.push({
      path: ['areas', townIndex, 'rect'],
      message: `town area "${town.id}" must contain the spawn point (${x}, ${z})`,
    });
  }
}

/** True when at least one cell whose centre lies inside the rectangle is walkable. */
function areaHasWalkableCell(
  nav: DecodedNav,
  area: { x: number; z: number; width: number; depth: number },
): boolean {
  const walkable = new Uint8Array(nav.cols * nav.rows);
  for (let i = 0; i < walkable.length; i++) walkable[i] = nav.blocked[i] === 1 ? 0 : 1;
  return areaReached(nav, walkable, area);
}

function areaReached(
  nav: DecodedNav,
  reached: Uint8Array,
  area: { x: number; z: number; width: number; depth: number },
): boolean {
  // Cells whose centre lies inside the rectangle.
  const c0 = Math.max(0, Math.ceil(area.x / nav.cellSize - 0.5));
  const c1 = Math.min(nav.cols - 1, Math.ceil((area.x + area.width) / nav.cellSize - 0.5) - 1);
  const r0 = Math.max(0, Math.ceil(area.z / nav.cellSize - 0.5));
  const r1 = Math.min(nav.rows - 1, Math.ceil((area.z + area.depth) / nav.cellSize - 0.5) - 1);
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) {
      if (reached[r * nav.cols + c] === 1) return true;
    }
  }
  return false;
}
