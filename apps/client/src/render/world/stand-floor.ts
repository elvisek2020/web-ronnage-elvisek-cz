/**
 * M6.4 (docs/modules/client-render-world.md): the floor of the dark woods. Trunks stand by `standDensity` of `@ronnage/shared`,
 * which ends on the line of a mob area, of the dense strip and of the 8 m biome blocks. Drawn like that, dark rectangles lay on the grass. Here
 * the same stands run out over some ten metres. Only a picture (ground colour, ferns): collision keeps the hard rule. Pure.
 */
import type { Biome } from '@ronnage/content-schema';
import {
  latticeNoise,
  SCATTER_DENSE,
  SCATTER_SEED,
  SCATTER_THIN,
  SCATTER_THIN_CIRCLES,
  STAND_BIOMES,
  STAND_MARGIN_M,
  standNoise,
} from '@ronnage/shared';

/** Metres over which a stand runs out towards a place of creatures and at the edge of the dense strip. */
const RUN_OUT_M = 14;
/** The edge of the dense strip wanders by this much (m, both ways). */
const WANDER_M = 11;
/** Regions are blocks of 8 m; those within this distance count for the share of dark wood around a point (m). */
const BLOCK_M = 8;
const TENT_M = 18;
/** Values of the stand noise where the floor begins to darken and where it is darkest: wider than the trunks, so it has no rim. */
const FLOOR_FROM = 0.46;
const FLOOR_FULL = 0.72;

const smooth = (t: number): number => {
  const c = Math.min(Math.max(t, 0), 1);
  return c * c * (3 - 2 * c);
};

/** 0–1: how much of the ground around a point is dark wood: the blocks near it, each weighted by a tent. */
function woodShare(biomeAt: (x: number, z: number) => Biome, x: number, z: number): number {
  const first = (at: number) => Math.floor((at - TENT_M) / BLOCK_M) * BLOCK_M + BLOCK_M / 2;
  let own = 0;
  let all = 0;
  for (let cz = first(z); cz < z + TENT_M; cz += BLOCK_M) {
    const wz = 1 - Math.abs(cz - z) / TENT_M;
    if (wz <= 0) continue;
    for (let cx = first(x); cx < x + TENT_M; cx += BLOCK_M) {
      const w = wz * (1 - Math.abs(cx - x) / TENT_M);
      if (w <= 0) continue;
      all += w;
      if (STAND_BIOMES.has(biomeAt(cx, cz))) own += w;
    }
  }
  return own / all;
}

/** Metres to the nearest place of creatures of the old land, at most `far`. */
function mobDistance(x: number, z: number, far: number): number {
  let best = far;
  for (const { x0, z0, x1, z1 } of SCATTER_THIN) {
    const dx = Math.max(x0 - x, 0, x - x1);
    const dz = Math.max(z0 - z, 0, z - z1);
    if (dx < best && dz < best) best = Math.min(best, Math.hypot(dx, dz));
  }
  for (const c of SCATTER_THIN_CIRCLES) {
    const [dx, dz] = [Math.abs(x - c.x), Math.abs(z - c.z)];
    if (dx < best + c.radius && dz < best + c.radius)
      best = Math.min(best, Math.max(0, Math.hypot(dx, dz) - c.radius));
  }
  return best;
}

/** How dark the floor is under the stands at a point, 0–1. */
export function standFloor(biomeAt: (x: number, z: number) => Biome, x: number, z: number): number {
  const share = woodShare(biomeAt, x, z);
  if (share === 0) return 0;
  let floor = smooth((standNoise(x, z) - FLOOR_FROM) / (FLOOR_FULL - FLOOR_FROM));
  if (floor > 0) {
    const reach = STAND_MARGIN_M + RUN_OUT_M;
    floor *= smooth((mobDistance(x, z, reach) - STAND_MARGIN_M) / RUN_OUT_M);
  }
  const wander = 2 * WANDER_M * (latticeNoise(SCATTER_SEED, x, z, 19, 905) - 0.5);
  for (const { x0, z0, x1, z1 } of SCATTER_DENSE) {
    const inside = Math.min(x - x0 + WANDER_M, x1 - x, z - z0, z1 - z) + wander;
    if (inside > -RUN_OUT_M / 2) floor = Math.max(floor, smooth(inside / RUN_OUT_M + 0.5));
  }
  return floor * smooth(share);
}
