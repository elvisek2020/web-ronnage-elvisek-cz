/**
 * M4.17 (docs/milestones/M4.17.md §M18, ADR 0061): a known waystone uncovers its whole region on the map.
 * The regions are the biome cells (8 m) of the zone scene, so the odd shapes of the land are kept. Pure.
 *
 * Derived on every device from what the server remembers (`discoveries`) and never written into the stored
 * fog (`fog.ts`): that one holds the own steps only.
 */
import { decodeGroundRuns, type WorldGuideWaystone, type ZoneScene } from '@ronnage/content-schema';
import { isRevealed, type FogGrid } from './fog';

/** The cells of every region of a zone and the region of every stone. */
export interface ZoneRegions {
  readonly cols: number;
  readonly rows: number;
  readonly cellM: number;
  /** Region of each cell (index into the palette of the scene). */
  readonly cells: ArrayLike<number>;
  readonly stones: readonly {
    readonly id: string;
    /** Where everybody begins: the first stone known by default. Its region is on the map from the start. */
    readonly known: boolean;
    /**
     * A stone one may know without having been there: another one known by default, or one a quest teaches (Kotvín). One can travel to it, but
     * its region is painted once the character was there.
     */
    readonly given: boolean;
    readonly region: number;
    readonly x: number;
    readonly z: number;
  }[];
}

/** The drawn fog: `bits` = own steps and known regions together. */
export interface ShownFog extends FogGrid {
  /**
   * How much of the paper lies on each cell (0 = uncovered … 255 = unseen): the edge of a known region
   * runs out over `EDGE_UNCOVERED`; own steps are always 0.
   */
  readonly paper: Uint8Array;
  /** Cells everybody sees from the start and nobody has walked yet: they are no part of „prozkoumáno“. */
  readonly given: number;
}

/** Share of the painting that shows in the outermost three rows of cells of a known region. */
export const EDGE_UNCOVERED = [0.35, 0.7, 1] as const;

/** Null for a zone without region cells or stones (nothing is uncovered then). */
export function zoneRegionsOf(
  scene: Pick<ZoneScene, 'biome'> | null,
  stones: readonly WorldGuideWaystone[],
): ZoneRegions | null {
  const biome = scene?.biome;
  if (!biome || stones.length === 0) return null;
  const { cols, rows, cell_size_m: cellM } = biome;
  const cells = decodeGroundRuns(biome.runs, cols * rows);
  const regionAt = (x: number, z: number) => {
    const col = Math.floor(x / cellM);
    const row = Math.floor(z / cellM);
    return col >= 0 && row >= 0 && col < cols && row < rows ? (cells[row * cols + col] ?? -1) : -1;
  };
  const home = stones.find(({ knownByDefault }) => knownByDefault);
  return {
    cols,
    rows,
    cellM,
    cells,
    stones: stones.map((stone) => ({
      id: stone.id,
      known: stone === home,
      given: (stone.knownByDefault && stone !== home) || stone.taught === true,
      region: regionAt(stone.x, stone.z),
      x: stone.x,
      z: stone.z,
    })),
  };
}

/**
 * The regions of the known stones: the one where everybody begins, those of found stones, and those of stones everybody knows but
 * only once the character was there (`own` = its steps): a new character of Lipovec does not see the port on its map.
 */
export function knownRegions(
  regions: ZoneRegions,
  discovered: ReadonlySet<string>,
  own: FogGrid | null = null,
): ReadonlySet<number> {
  const known = new Set<number>();
  const wasAt = (x: number, z: number) =>
    own !== null && isRevealed(own, Math.floor(x / own.cellM), Math.floor(z / own.cellM));
  for (const { given, id, known: isHome, region, x, z } of regions.stones) {
    if (region < 0) continue;
    // The server lists the given ones among the found ones, so its word says nothing about them.
    if (isHome || (given ? wasAt(x, z) : discovered.has(id))) known.add(region);
  }
  return known;
}

/**
 * What the map shows: the own steps and the known regions in a NEW grid (`own` stays untouched).
 * The rows of a region next to unseen land are only partly uncovered, so its shape has no hard edge; the
 * edge of the map and land the character walked through are no such edge.
 */
export function shownFog(
  own: FogGrid,
  regions: ZoneRegions | null,
  known: ReadonlySet<number>,
): ShownFog {
  const { cols, rows, cellM } = own;
  const total = cols * rows;
  const bits = own.bits.slice();
  const paper = new Uint8Array(total);
  /** Rows of cells to the nearest unseen one, at most `reach`; own steps always `reach`. */
  const reach = EDGE_UNCOVERED.length;
  const depth = new Uint8Array(total);
  const ownCell = new Uint8Array(total);
  const gifts = regions ? knownRegions(regions, new Set()) : new Set<number>();
  let given = 0;
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const i = row * cols + col;
      if (isRevealed(own, col, row)) {
        ownCell[i] = 1;
        depth[i] = reach;
        continue;
      }
      if (!regions) continue;
      const rc = Math.floor(((col + 0.5) * cellM) / regions.cellM);
      const rr = Math.floor(((row + 0.5) * cellM) / regions.cellM);
      if (rc >= regions.cols || rr >= regions.rows) continue;
      const region = regions.cells[rr * regions.cols + rc] ?? -1;
      if (!known.has(region)) continue;
      if (gifts.has(region)) given++;
      depth[i] = reach;
      bits[i >> 3] = (bits[i >> 3] as number) | (1 << (i & 7));
    }
  }
  // Two sweeps (chamfer): one row of cells deeper with every step away from unseen land.
  const relax = (i: number, neighbour: number) => {
    const next = (depth[neighbour] as number) + 1;
    if (next < (depth[i] as number)) depth[i] = next;
  };
  const sweep = (from: number, to: number, step: 1 | -1) => {
    for (let i = from; i !== to; i += step) {
      if (depth[i] === 0 || ownCell[i] === 1) continue;
      const col = i % cols;
      const row = (i - col) / cols;
      const side = step > 0 ? col > 0 : col < cols - 1;
      const line = step > 0 ? row > 0 : row < rows - 1;
      if (side) relax(i, i - step);
      if (!line) continue;
      const above = i - step * cols;
      relax(i, above);
      if (col > 0) relax(i, above - 1);
      if (col < cols - 1) relax(i, above + 1);
    }
  };
  sweep(0, total, 1);
  sweep(total - 1, -1, -1);
  for (let i = 0; i < total; i++) {
    const d = depth[i] as number;
    paper[i] = d === 0 ? 255 : Math.round((1 - (EDGE_UNCOVERED[d - 1] ?? 1)) * 255);
  }
  return { cols, rows, cellM, bits, paper, given };
}

/** The fog has a soft edge (`shownFog`), else every cell is either seen or not. */
export function paperOf(fog: FogGrid | ShownFog): Uint8Array {
  if ('paper' in fog) return fog.paper;
  const paper = new Uint8Array(fog.cols * fog.rows);
  for (let row = 0; row < fog.rows; row++) {
    for (let col = 0; col < fog.cols; col++) {
      if (!isRevealed(fog, col, row)) paper[row * fog.cols + col] = 255;
    }
  }
  return paper;
}
