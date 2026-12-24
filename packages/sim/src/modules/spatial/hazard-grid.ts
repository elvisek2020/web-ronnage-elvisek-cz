import { MAP_CELL_SIZE_M, type ContentBundle, type GroundType } from '@ronnage/content-schema';

/**
 * M4.18 (docs/milestones/M4.18.md §2, ADR 0070): where the ground of a zone hurts. One byte per NAVIGATION cell (same
 * index as `NavGrid.blocked`): 0 = harmless, n = `ids[n - 1]`. Built from the 1 m ground grid of the compiled map and
 * `balance.hazards.grounds`, the grid the client draws from too: one rule for one look. Shared, read-only.
 */
export interface HazardGrid {
  readonly cols: number;
  readonly rows: number;
  readonly cellSize: number;
  /** Hazard ids (= ground types), in the order of `balance.hazards.grounds`. */
  readonly ids: readonly GroundType[];
  readonly cells: Uint8Array;
  /** Navigation cells that hold every hazardous one (inclusive): a path search elsewhere never looks at `cells`. */
  readonly bounds: {
    readonly c0: number;
    readonly r0: number;
    readonly c1: number;
    readonly r1: number;
  };
}

const cache = new WeakMap<object, Map<string, HazardGrid | null>>();

/** The hazard grid of a zone; null without a map, without `balance.hazards` or without a single such cell. */
export function hazardGridFor(content: ContentBundle, zoneId: string): HazardGrid | null {
  const rules = content.balance.hazards;
  const zone = Object.hasOwn(content.zones, zoneId) ? content.zones[zoneId] : undefined;
  if (!rules || zone?.map === undefined) return null;
  const map = Object.hasOwn(content.maps, zone.map) ? content.maps[zone.map] : undefined;
  if (!map) return null;
  let byZone = cache.get(rules);
  if (!byZone) {
    byZone = new Map();
    cache.set(rules, byZone);
  }
  let grid = byZone.get(zoneId);
  if (grid !== undefined) return grid;
  const { ground, nav } = map;
  const ids = Object.keys(rules.grounds) as GroundType[];
  const scale = Math.round(ground.cell_size_m / nav.cell_size_m);
  const cells = new Uint8Array(nav.cols * nav.rows);
  const bounds = { c0: nav.cols, r0: nav.rows, c1: -1, r1: -1 };
  let index = 0;
  for (let i = 0; i + 1 < ground.runs.length; i += 2) {
    const run = ground.runs[i] as number;
    const type = ground.palette[ground.runs[i + 1] as number];
    const code = type === undefined ? 0 : ids.indexOf(type) + 1;
    if (code > 0) {
      for (let cell = index; cell < index + run; cell++) {
        const col = (cell % ground.cols) * scale;
        const row = Math.floor(cell / ground.cols) * scale;
        for (let dr = 0; dr < scale; dr++) {
          for (let dc = 0; dc < scale; dc++) cells[(row + dr) * nav.cols + col + dc] = code;
        }
        bounds.c0 = Math.min(bounds.c0, col);
        bounds.r0 = Math.min(bounds.r0, row);
        bounds.c1 = Math.max(bounds.c1, col + scale - 1);
        bounds.r1 = Math.max(bounds.r1, row + scale - 1);
      }
    }
    index += run;
  }
  grid =
    bounds.c1 < 0
      ? null
      : { cols: nav.cols, rows: nav.rows, cellSize: nav.cell_size_m, ids, cells, bounds };
  byZone.set(zoneId, grid);
  return grid;
}

/** Id of the hazard under a point, null = harmless or outside. */
export function hazardAt(grid: HazardGrid, x: number, z: number): GroundType | null {
  const size = grid.cellSize || MAP_CELL_SIZE_M;
  const col = Math.floor(x / size);
  const row = Math.floor(z / size);
  if (!(col >= 0 && row >= 0 && col < grid.cols && row < grid.rows)) return null;
  const code = grid.cells[row * grid.cols + col] as number;
  return code === 0 ? null : (grid.ids[code - 1] ?? null);
}
