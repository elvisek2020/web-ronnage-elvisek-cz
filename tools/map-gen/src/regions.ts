/**
 * Where the regions, roads and places of the old land lie (M6.2 §3.8, split out of ./world in M4.17 because the
 * heights need them as well): distance rasters and the organic borders of the biomes.
 */
import type { Biome } from '@ronnage/content-schema';
import { distanceToRect, distanceToSegment, inRect, inValley } from './canvas';
import { rect, type Point, type Rect } from './layout';
import { fbm, hashInts } from './random';
import {
  BIOME_PRIORITY,
  REGIONS,
  ROADS,
  SETTLEMENTS,
  TRAILS,
  WAYSTONES,
  WORLD_MOB_AREAS,
  WORLD_SIZE_M,
} from './world-layout';

// --- distance raster (1 m) --------------------------------------------------------------------------

/** Minimum distance (m) to registered features on a 1 m raster, capped at `max`. */
export class DistanceField {
  readonly size = WORLD_SIZE_M;
  readonly d: Float32Array;

  constructor(readonly max: number) {
    this.d = new Float32Array(this.size * this.size).fill(max);
  }

  addPolyline(points: readonly Point[], extra = 0): void {
    for (let k = 0; k + 1 < points.length; k++) {
      const a = points[k] as Point;
      const b = points[k + 1] as Point;
      const x0 = Math.max(0, Math.floor(Math.min(a.x, b.x) - this.max));
      const x1 = Math.min(this.size - 1, Math.ceil(Math.max(a.x, b.x) + this.max));
      const z0 = Math.max(0, Math.floor(Math.min(a.z, b.z) - this.max));
      const z1 = Math.min(this.size - 1, Math.ceil(Math.max(a.z, b.z) + this.max));
      for (let z = z0; z <= z1; z++) {
        for (let x = x0; x <= x1; x++) {
          const dist = Math.max(0, distanceToSegment(x + 0.5, z + 0.5, a, b) - extra);
          const index = z * this.size + x;
          if (dist < (this.d[index] as number)) this.d[index] = dist;
        }
      }
    }
  }

  addRect(area: Rect, extra = 0): void {
    const x0 = Math.max(0, Math.floor(area.x0 - this.max));
    const x1 = Math.min(this.size - 1, Math.ceil(area.x1 + this.max));
    const z0 = Math.max(0, Math.floor(area.z0 - this.max));
    const z1 = Math.min(this.size - 1, Math.ceil(area.z1 + this.max));
    for (let z = z0; z <= z1; z++) {
      for (let x = x0; x <= x1; x++) {
        const dist = Math.max(0, distanceToRect(area, x + 0.5, z + 0.5) - extra);
        const index = z * this.size + x;
        if (dist < (this.d[index] as number)) this.d[index] = dist;
      }
    }
  }

  addCircle(cx: number, cz: number, radius: number): void {
    this.addRect(rect(cx, cz, cx, cz), radius);
  }

  at(x: number, z: number): number {
    const c = Math.min(this.size - 1, Math.max(0, Math.floor(x)));
    const r = Math.min(this.size - 1, Math.max(0, Math.floor(z)));
    return this.d[r * this.size + c] as number;
  }
}

// --- biomes -----------------------------------------------------------------------------------------

/** Region of a point by the rects of M6.2 §3.8 (priority order where rects overlap). */
export function biomeAtPoint(x: number, z: number, allowValley = true): Biome {
  for (const id of BIOME_PRIORITY) {
    if (id === 'valley' && !allowValley) continue;
    const region = REGIONS.find((entry) => entry.id === id);
    if (region && inRect(region.rect, x, z)) return id;
  }
  // Ridge bands and gaps: the nearest new region (never the valley).
  let best: Biome = 'glades';
  let bestDistance = Infinity;
  for (const id of BIOME_PRIORITY) {
    if (id === 'valley') continue;
    const region = REGIONS.find((entry) => entry.id === id);
    if (!region) continue;
    const d = distanceToRect(region.rect, x, z);
    if (d < bestDistance) {
      bestDistance = d;
      best = id;
    }
  }
  return best;
}

/**
 * Amplitude (m) of the domain warp that turns the region rects into organic borders. M6.2 round
 * 3: two octaves (±`BIOME_WARP_M` at a 180 m scale plus ±`BIOME_WARP_FINE_M` at 50 m; was one
 * ±26 m octave at 72 m), so ~250 m regions no longer read as a quilt of rectangles.
 */
export const BIOME_WARP_M = 45;
export const BIOME_WARP_FINE_M = 12;

/**
 * Biome of a point with organic borders: the region rects are looked up at a smoothly warped
 * position, so neighbouring regions interlock over ~50 m instead of meeting on straight lines.
 * The valley window stays exactly `valley` and the valley never leaks out of it.
 */
export function warpedBiomeAt(x: number, z: number, seed: number): Biome {
  if (inValley(x, z)) return 'valley';
  const wx =
    x +
    2 * BIOME_WARP_M * (fbm(hashInts(seed, 530), x, z, 180) - 0.5) +
    2 * BIOME_WARP_FINE_M * (fbm(hashInts(seed, 532), x, z, 50) - 0.5);
  const wz =
    z +
    2 * BIOME_WARP_M * (fbm(hashInts(seed, 531), x, z, 180) - 0.5) +
    2 * BIOME_WARP_FINE_M * (fbm(hashInts(seed, 533), x, z, 50) - 0.5);
  return biomeAtPoint(wx, wz, false);
}

/** Centres of landmark places that keep pools and cracks away. */
const LANDMARK_POINTS: readonly Point[] = [
  { x: 330, z: 150 },
  { x: 270, z: 300 },
  { x: 760, z: 80 },
  { x: 640, z: 240 },
  { x: 120, z: 730 },
  { x: 40, z: 900 },
  { x: 813, z: 375 }, // Vyhlídka na Hřebeni (M6.4)
  { x: 480, z: 720 },
  { x: 560, z: 860 },
  { x: 560, z: 980 },
  { x: 850, z: 600 },
  { x: 108, z: 560 },
];

/** Distances to roads and trails (centre lines) and to the places that must stay open. */
export interface WorldDistances {
  roads: DistanceField;
  /** Towns, camps, waystones, landmarks, mob areas and trails. */
  keep: DistanceField;
}

let distances: WorldDistances | undefined;

/** The distance rasters of the fixed layout (built once: they depend on constants only). */
export function worldDistances(): WorldDistances {
  if (distances) return distances;
  const roads = new DistanceField(48);
  for (const road of ROADS) roads.addPolyline(road.points);
  for (const trail of TRAILS) roads.addPolyline(trail.points);
  const keep = new DistanceField(40);
  for (const town of SETTLEMENTS) keep.addRect(town.rect);
  for (const stone of WAYSTONES) keep.addCircle(stone.x, stone.z, 0);
  for (const { area } of WORLD_MOB_AREAS) keep.addRect(area);
  for (const trail of TRAILS) keep.addPolyline(trail.points);
  for (const point of LANDMARK_POINTS) keep.addCircle(point.x, point.z, 0);
  distances = { roads, keep };
  return distances;
}
