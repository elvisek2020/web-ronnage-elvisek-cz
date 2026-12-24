/**
 * M6.3 land around the walls that was still empty (docs/milestones/M6.3.md §16.8): the fenced pasture
 * with hay stacks left of the harbour road, and the strip between the Stříbrnice and the eastern wall
 * with its bushes, the footpath and the washing place of the town. Hand placed; the walkable ground
 * keeps its ways (every fence has gaps).
 */
import { GROUND_INDEX, nearestOnPolyline, polylineBounds } from './canvas';
import type { Point } from './layout';
import { valueNoise } from './random';
import { disc, facingDeg, round2, type SouthCtx } from './south-canvas';
import { fence } from './place-prop';
import { gardenBed, plantTree, roll } from './south-land';
import { PASTURES } from './south-layout';
import { southSeed } from './south-shape';
import { WASHING_PLACE } from './south-waters';

const G = GROUND_INDEX;

export function dressMeadows(ctx: SouthCtx): void {
  for (const pasture of PASTURES) fencePasture(ctx, pasture);
  dressRiverside(ctx);
}

function fencePasture(ctx: SouthCtx, pasture: (typeof PASTURES)[number]): void {
  const { points } = pasture;
  for (let k = 0; k < points.length; k++) {
    const a = points[k] as Point;
    const b = points[(k + 1) % points.length] as Point;
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    const at = (s: number): Point => ({
      x: a.x + ((b.x - a.x) * s) / length,
      z: a.z + ((b.z - a.z) * s) / length,
    });
    // A gap of 5 m in the middle of every side.
    fence(ctx, at(0.4), at(length / 2 - 2.5));
    fence(ctx, at(length / 2 + 2.5), at(length - 0.4));
  }
  pasture.stacks.forEach(({ x, z }, k) => {
    if (!ctx.isFree(x, z, 1.8)) return;
    const scale = round2(1.05 + 0.45 * roll(ctx.seed, pasture.id, k, 1));
    disc(ctx.canvas, x, z, 1.1 * scale);
    ctx.props.push({
      model: 'hay_stack',
      x,
      z,
      rotationDeg: Math.round(360 * roll(ctx.seed, pasture.id, k, 2)),
      scale,
    });
  });
  for (const { x, z } of pasture.oaks) plantTree(ctx, 'tree_oak', x, z, 1.15);
  const { x, z } = pasture.trough;
  if (ctx.isFree(x, z, 0.8)) {
    ctx.props.push({ model: 'clutter', style: 'trough', x, z, rotationDeg: 90 });
  }
}

/** Footpath below the wall, from the bridge to the washing place and down to the beach (m). */
const RIVER_PATH: readonly Point[] = [
  { x: 624.5, z: 1303 },
  { x: 624.2, z: 1297 },
  { x: 626.4, z: 1292 },
  { x: 624, z: 1284 },
  { x: 622.6, z: 1270 },
  { x: 624.5, z: 1256 },
];

function dressRiverside(ctx: SouthCtx): void {
  const { canvas, seed, props } = ctx;
  canvas.forRect(polylineBounds(RIVER_PATH, 2), (index, x, z) => {
    if (canvas.blocked[index]) return;
    const ground = canvas.ground[index];
    if (ground !== G.grass && ground !== G.mud) return;
    const { distance } = nearestOnPolyline(RIVER_PATH, x, z);
    if (distance < 0.75 + 0.5 * valueNoise(southSeed(seed, 42), x, z, 3)) {
      canvas.ground[index] = G.sand;
    }
  });
  // The washing place: gravel at the water, planks to kneel on, washing on a line, baskets.
  const wz = WASHING_PLACE.z;
  let wx = 624;
  while (wx < 640 && canvas.ground[canvas.indexAt(wx, wz)] !== G.water) wx += 0.5;
  canvas.forCircle(wx - 2, wz, 3.6, (index) => {
    const ground = canvas.ground[index];
    if (!canvas.blocked[index] && (ground === G.grass || ground === G.mud)) {
      canvas.ground[index] = G.sand;
    }
  });
  props.push({
    model: 'dock',
    x: wx + 0.6,
    z: wz,
    rotationDeg: 90,
    width: 3,
    depth: 3,
    height: 0.3,
  });
  const visual = (
    model: 'clutter' | 'clothes_line' | 'bench' | 'wagon',
    x: number,
    z: number,
    rotationDeg: number,
    extra: Partial<(typeof props)[number]> = {},
  ) => {
    if (ctx.isFree(x, z, 0)) props.push({ model, x, z, rotationDeg, ...extra });
  };
  // Its own posts (a low line), clear of the birch at the wall.
  visual('clothes_line', 627.8, 1290, 90, { width: 4.6, height: 2.15 });
  visual('clutter', 627.4, 1293.6, 40, { style: 'trough' });
  visual('clutter', 625.6, 1287.6, 200, { style: 'sacks' });
  visual('bench', 622.4, 1291.6, facingDeg(1, 0));
  visual('wagon', 623, 1281.4, 14, { style: 'handcart' });
  gardenBed(ctx, 621.2, 1276, 1.5, 5, 'cabbage');
  gardenBed(ctx, 621.2, 1268.4, 1.5, 5, 'flowers');
  // Bushes in loose groups at the foot of the wall and on the bank, a few young trees.
  for (let z = 1244; z < 1398; z += 1.9) {
    if (Math.abs(z - 1308) < 9) continue;
    const r = (salt: number) => roll(seed, 'riverside', Math.round(z * 10), salt);
    const group = valueNoise(southSeed(seed, 43), 0, z, 10);
    if (group < 0.42) continue;
    const x = 619.4 + 2.6 * r(0);
    if (r(1) < 0.72) plantTree(ctx, 'bush', x, z, 0.7 + 0.65 * r(2));
    else if (r(1) > 0.93) plantTree(ctx, 'tree_birch', x + 1, z, 0.6 + 0.25 * r(2));
  }
}
