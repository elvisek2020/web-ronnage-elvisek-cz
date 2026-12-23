/**
 * M6.3: the shared state of the coast painters (./south, ./south-land, ./south-dressing) and small
 * helpers. `built` marks footprints of buildings, walls and towers, so roads never cut into them.
 */
import { expand, nearestOnPolyline, type Canvas } from './canvas';
import type { Point, Rect } from './layout';
import type { HeightSamples } from './south-heights';
import { PASS_ROAD } from './south-layout';
import type { SouthShape } from './south-shape';
import type { PropSpec } from './world';

export interface SouthCtx {
  canvas: Canvas;
  north: Canvas;
  field: HeightSamples;
  seed: number;
  shape: SouthShape;
  props: PropSpec[];
  /** 1 = inside a building, wall or tower. */
  built: Uint8Array;
  /** Points where somebody stands or something is used: 1.5 m around them stay free. */
  spots: Point[];
  /** True when no blocked cell and no spot (+1.5 m) lies within `clear` metres. */
  isFree(x: number, z: number, clear: number): boolean;
  isFreeRect(area: Rect, clear: number): boolean;
}

/** Free space (m) around the people and quest objects of stage 2. */
export const SPOT_CLEARANCE_M = 1.5;

export function createSouthCtx(
  base: Omit<SouthCtx, 'props' | 'built' | 'isFree' | 'isFreeRect'>,
): SouthCtx {
  const { canvas, spots } = base;
  return {
    ...base,
    props: [],
    built: new Uint8Array(canvas.blocked.length),
    isFree(x, z, clear) {
      if (canvas.indexAt(x, z) < 0) return false;
      let free = true;
      canvas.forCircle(x, z, Math.max(clear, 0.4), (index) => {
        if (canvas.blocked[index]) free = false;
      });
      return (
        free && !spots.some((spot) => Math.hypot(spot.x - x, spot.z - z) < clear + SPOT_CLEARANCE_M)
      );
    },
    isFreeRect(area, clear) {
      const grown = expand(area, clear);
      let free = true;
      canvas.forRect(grown, (index) => {
        if (canvas.blocked[index]) free = false;
      });
      const keep = expand(area, SPOT_CLEARANCE_M);
      return (
        free && !spots.some((p) => p.x > keep.x0 && p.x < keep.x1 && p.z > keep.z0 && p.z < keep.z1)
      );
    },
  };
}

export const round2 = (value: number) => Math.round(value * 100) / 100;
/** Tiled rotation of a prop whose local +z axis (front) follows (dx, dz). */
export const facingDeg = (dx: number, dz: number) =>
  round2((-Math.atan2(dx, dz) * 180) / Math.PI) || 0;

/** Blocks a disc (tower, trunk, stone). */
export function disc(canvas: Canvas, x: number, z: number, radius: number): void {
  canvas.forCircle(x, z, radius, (index) => {
    canvas.blocked[index] = 1;
  });
}

/** Distance to the centre line of the open pass road (m): the §4.1 corridor test. */
export function corridorDistance(x: number, z: number): number {
  return nearestOnPolyline(PASS_ROAD.points, x, z).distance;
}
