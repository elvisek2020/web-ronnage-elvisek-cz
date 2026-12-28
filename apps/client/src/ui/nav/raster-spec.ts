/**
 * Zone raster spec (docs/milestones/M4.5.md §7.3): the draw operations of one picture of the
 * whole zone at `RASTER_PX_PER_M` (2 px per metre), built once per scene. Pure – the canvas glue
 * (`raster.ts`) only replays the ops. Ground cells first (merged into horizontal runs per row),
 * then trees and large rocks as dots, then structures as rotated rectangles. Bushes, small rocks
 * and signposts are skipped (noise at this scale).
 */
import {
  decodeGroundRuns,
  type MapProp,
  type PropModel,
  type ZoneScene,
} from '@ronnage/content-schema';
import { castleBoxes, type CastleBox } from '../atlas/castle-paint';
import {
  CASTLE_COLORS,
  DOT_COLORS,
  FLAT_GROUND_COLOR,
  GROUND_COLORS,
  OUTSIDE_COLOR,
  STRUCTURE_COLORS,
} from './palette';

export const RASTER_PX_PER_M = 2;

/** Axis-aligned filled rectangle (raster pixels). */
export interface RasterRectOp {
  kind: 'rect';
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
}

/** Filled rectangle of size w × h centred at (cx, cy), turned by `angle` (canvas `rotate`). */
export interface RasterBoxOp {
  kind: 'box';
  cx: number;
  cy: number;
  w: number;
  h: number;
  angle: number;
  color: string;
}

/** Filled circle. */
export interface RasterDotOp {
  kind: 'dot';
  cx: number;
  cy: number;
  r: number;
  color: string;
}

export type RasterOp = RasterRectOp | RasterBoxOp | RasterDotOp;

export interface RasterSpec {
  widthPx: number;
  heightPx: number;
  pxPerM: number;
  /** Fill of the whole raster before the ops (flat placeholder without a scene). */
  background: string;
  ops: RasterOp[];
}

/**
 * Footprints (width × depth, metres) used when a prop has no size of its own; the same defaults
 * as the 3D props (`render/props.ts`), copied so the map does not depend on the renderer.
 */
const DEFAULT_FOOTPRINT: Readonly<Partial<Record<PropModel, { width: number; depth: number }>>> = {
  tree_pine: { width: 2.6, depth: 2.6 },
  tree_oak: { width: 3, depth: 3 },
  rock_large: { width: 2.8, depth: 2.8 },
  house: { width: 10, depth: 8 },
  wall: { width: 4, depth: 1 },
  gate: { width: 8, depth: 1.4 },
  fence: { width: 4, depth: 0.2 },
  well: { width: 2.2, depth: 2.2 },
  bridge: { width: 13, depth: 6 },
  stall: { width: 3, depth: 2 },
  ruin_tower: { width: 6, depth: 6 },
};

/** Thin structures stay visible: at least this many raster pixels across. */
const MIN_STRUCTURE_PX = 1.5;
/** Trees and rocks are drawn smaller than their crown so the paths between them stay readable. */
const DOT_SHARE = 0.32;
const MIN_DOT_PX = 1;

/** Structures under the others first (the bridge lies below walls and stalls). */
const STRUCTURE_ORDER: readonly PropModel[] = [
  'bridge',
  'fence',
  'stall',
  'well',
  'house',
  'ruin_tower',
  'wall',
  'gate',
];

function footprint(prop: MapProp): { width: number; depth: number } {
  const fallback = DEFAULT_FOOTPRINT[prop.model] ?? { width: 1, depth: 1 };
  return {
    width: (prop.width ?? fallback.width) * prop.scale,
    depth: (prop.depth ?? fallback.depth) * prop.scale,
  };
}

function groundOps(scene: ZoneScene, pxPerM: number, ops: RasterOp[]): void {
  const { cols, rows, cell_size_m: cellM, palette, runs } = scene.ground;
  let cells: Uint8Array;
  try {
    cells = decodeGroundRuns(runs, cols * rows);
  } catch {
    return; // A broken grid leaves the flat background (never fatal for the HUD).
  }
  const cellPx = cellM * pxPerM;
  for (let row = 0; row < rows; row++) {
    let col = 0;
    while (col < cols) {
      const value = cells[row * cols + col] as number;
      let end = col + 1;
      while (end < cols && cells[row * cols + end] === value) end++;
      const type = palette[value];
      const color = type ? GROUND_COLORS[type] : FLAT_GROUND_COLOR;
      if (color !== FLAT_GROUND_COLOR) {
        ops.push({
          kind: 'rect',
          x: col * cellPx,
          y: row * cellPx,
          w: (end - col) * cellPx,
          h: cellPx,
          color,
        });
      }
      col = end;
    }
  }
}

/** H1: a part of the castle, whose walls are no props of the map. */
const castleOp = ({ paint, x0, z0, x1, z1 }: CastleBox, pxPerM: number): RasterRectOp => ({
  ...{ kind: 'rect', x: x0 * pxPerM, y: z0 * pxPerM },
  ...{ w: (x1 - x0) * pxPerM, h: (z1 - z0) * pxPerM, color: CASTLE_COLORS[paint] },
});

/**
 * @param scene the baked zone scene, or null (no map: only the flat background of the zone size)
 * @param size zone extent in metres (`ZoneInfo.width/depth`), used when there is no scene
 */
export function minimapRasterSpec(
  scene: ZoneScene | null,
  size: { width: number; depth: number },
  pxPerM = RASTER_PX_PER_M,
): RasterSpec {
  const widthM = scene ? scene.width_m : size.width;
  const depthM = scene ? scene.depth_m : size.depth;
  const spec: RasterSpec = {
    widthPx: Math.max(1, Math.ceil(widthM * pxPerM)),
    heightPx: Math.max(1, Math.ceil(depthM * pxPerM)),
    pxPerM,
    background: widthM > 0 && depthM > 0 ? FLAT_GROUND_COLOR : OUTSIDE_COLOR,
    ops: [],
  };
  if (!scene) return spec;
  groundOps(scene, pxPerM, spec.ops);

  for (const prop of scene.props) {
    const color = DOT_COLORS[prop.model];
    if (!color) continue;
    const { width, depth } = footprint(prop);
    spec.ops.push({
      kind: 'dot',
      cx: prop.x * pxPerM,
      cy: prop.z * pxPerM,
      r: Math.max(MIN_DOT_PX, (Math.max(width, depth) / 2) * DOT_SHARE * pxPerM),
      color,
    });
  }

  for (const model of STRUCTURE_ORDER) {
    const color = STRUCTURE_COLORS[model];
    if (!color) continue;
    for (const prop of scene.props) {
      if (prop.model !== model) continue;
      const { width, depth } = footprint(prop);
      spec.ops.push({
        kind: 'box',
        cx: prop.x * pxPerM,
        cy: prop.z * pxPerM,
        w: Math.max(MIN_STRUCTURE_PX, width * pxPerM),
        h: Math.max(MIN_STRUCTURE_PX, depth * pxPerM),
        // three.js turns +Y by `rot` (x' = x cos + z sin); canvas rotate(a) turns the other way.
        angle: -prop.rot,
        color,
      });
    }
  }
  for (const box of castleBoxes(scene)) spec.ops.push(castleOp(box, pxPerM));
  return spec;
}
