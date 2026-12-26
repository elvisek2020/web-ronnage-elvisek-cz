/**
 * Cross-checks between a zone (content/zones/*.yaml) and its compiled map (M2.md §4.3): size,
 * walkable spawn point / NPCs / mob spawn centres, mob spawn areas that exist and contain walkable
 * cells (M3), and reachability of every mob area. M4.5: every named zone area contains a walkable
 * cell, and the first `town` area contains the spawn point.
 */
import { decodeBlockedRuns, floodStartsOf, type ZoneMap } from '@ronnage/content-schema';

/** Minimal zone shape needed by the checks (a subset of the zone schema output). */
interface ZoneLike {
  size: { width: number; depth: number };
  spawn_point: { x: number; z: number };
  spawns: readonly ({ center: { x: number; z: number } } | { area: string })[];
  npcs: readonly { x: number; z: number }[];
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

const DECODED = new WeakMap<ZoneMap['nav'], DecodedNav>();

/** Decoded navigation grid of a compiled map (cached per map; treat the result as read-only). */
export function decodeNav(map: ZoneMap): DecodedNav {
  const cached = DECODED.get(map.nav);
  if (cached) return cached;
  const { cols, rows, cell_size_m: cellSize, blocked_runs: runs } = map.nav;
  const nav = { cols, rows, cellSize, blocked: decodeBlockedRuns(runs, cols * rows) };
  DECODED.set(map.nav, nav);
  return nav;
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

/**
 * Connected components (4-neighbour) of the walkable cells, labelled 1.. (0 = blocked); cached per
 * `blocked` array, so repeated reachability questions on the 2048² world grid (M6.2) stay cheap.
 */
const COMPONENTS = new WeakMap<Uint8Array, Int32Array>();

function componentsOf(nav: DecodedNav): Int32Array {
  const cached = COMPONENTS.get(nav.blocked);
  if (cached) return cached;
  const { cols, blocked } = nav;
  const count = nav.cols * nav.rows;
  const labels = new Int32Array(count);
  const queue = new Int32Array(count);
  let next = 0;
  for (let seed = 0; seed < count; seed++) {
    if (labels[seed] !== 0 || blocked[seed] !== 0) continue;
    next++;
    let head = 0;
    let tail = 0;
    queue[tail++] = seed;
    labels[seed] = next;
    while (head < tail) {
      const index = queue[head++] as number;
      const col = index % cols;
      if (col > 0 && labels[index - 1] === 0 && blocked[index - 1] === 0) {
        labels[index - 1] = next;
        queue[tail++] = index - 1;
      }
      if (col < cols - 1 && labels[index + 1] === 0 && blocked[index + 1] === 0) {
        labels[index + 1] = next;
        queue[tail++] = index + 1;
      }
      if (index >= cols && labels[index - cols] === 0 && blocked[index - cols] === 0) {
        labels[index - cols] = next;
        queue[tail++] = index - cols;
      }
      if (index < count - cols && labels[index + cols] === 0 && blocked[index + cols] === 0) {
        labels[index + cols] = next;
        queue[tail++] = index + cols;
      }
    }
  }
  COMPONENTS.set(nav.blocked, labels);
  return labels;
}

/** 4-neighbour flood fill over walkable cells; returns 1 for every reachable cell. */
export function floodFill(nav: DecodedNav, startIndex: number): Uint8Array {
  const reached = new Uint8Array(nav.cols * nav.rows);
  if (startIndex < 0 || nav.blocked[startIndex] !== 0) return reached;
  const labels = componentsOf(nav);
  const label = labels[startIndex] as number;
  for (let i = 0; i < reached.length; i++) if (labels[i] === label) reached[i] = 1;
  return reached;
}

/** Cells some character ever gets to: on foot from the spawn point or from where a portal of the zone ends (R2.4). */
export function reachedInZone(
  nav: DecodedNav,
  zone: Parameters<typeof floodStartsOf>[0],
): Uint8Array {
  const reached = new Uint8Array(nav.cols * nav.rows);
  for (const { x, z } of floodStartsOf(zone)) {
    const start = cellIndexAt(nav, x, z);
    if (start < 0 || reached[start] === 1) continue;
    const own = floodFill(nav, start);
    for (let i = 0; i < reached.length; i++) if (own[i] === 1) reached[i] = 1;
  }
  return reached;
}

/** Step of `isNear` (m), the edge of a cell. */
const NEAR_STEP_M = 0.5;

/** R2.4: can somebody stand within `radius` of a thing (a portal, a bowl)? It may stand on closed ground itself. */
export function isNear(
  { x, z }: { x: number; z: number },
  radius: number,
  isGround: (point: { x: number; z: number }) => boolean,
): boolean {
  for (let dx = -radius; dx <= radius; dx += NEAR_STEP_M)
    for (let dz = -radius; dz <= radius; dz += NEAR_STEP_M)
      if (Math.hypot(dx, dz) <= radius && isGround({ x: x + dx, z: z + dz })) return true;
  return false;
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
    if (!isWalkableAt(nav, npc.x, npc.z)) {
      problems.push({
        path: ['npcs', i],
        message: `NPC position ${fmt(npc)} is not walkable in ${map.id}`,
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
  // M6.2: scan the rect directly (a full-grid copy per area is slow on the 2048² world grid).
  const c0 = Math.max(0, Math.ceil(area.x / nav.cellSize - 0.5));
  const c1 = Math.min(nav.cols - 1, Math.ceil((area.x + area.width) / nav.cellSize - 0.5) - 1);
  const r0 = Math.max(0, Math.ceil(area.z / nav.cellSize - 0.5));
  const r1 = Math.min(nav.rows - 1, Math.ceil((area.z + area.depth) / nav.cellSize - 0.5) - 1);
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) if (nav.blocked[r * nav.cols + c] === 0) return true;
  }
  return false;
}

/** True when at least one reached cell has its centre inside the rectangle. */
export function areaReached(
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
