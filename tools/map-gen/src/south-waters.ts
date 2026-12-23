/**
 * M6.3 dressing of the waters outside the harbour (docs/milestones/M6.3.md §4.3): the pool of
 * Stříbrný pád, the banks of the Stříbrnice with a small landing stage, and the surf rocks and sea
 * stacks at the foot of Vraní oko. Everything stands on blocked cells (water, banks) or blocks only its
 * own footprint, so the walkable land keeps its paths. Random choices hash a tag and a position index
 * along the line, with their own streams.
 */
import { GROUND_INDEX } from './canvas';
import { SILVER_FALLS } from './south-layout';
import { valueNoise } from './random';
import { disc, round2, type SouthCtx } from './south-canvas';
import { roll } from './south-land';
import { southSeed } from './south-shape';

const G = GROUND_INDEX;

/** The washing place of the town on the western bank, below the wall (./south-meadows). */
export const WASHING_PLACE = { z: 1291 } as const;

/**
 * Rock beside Stříbrný pád (offset from the fall, scale; radius = 1.4 × scale), three clear sizes: two
 * buttresses, a few blocks leaning on them, stones in the shallows. The client draws them as broken
 * rock of the cliff itself (`fall-rocks.ts`), sunk into the slope, so they need no rows.
 */
const FALL_ROCKS: readonly (readonly [dx: number, dz: number, scale: number])[] = [
  // Buttresses.
  [-9.6, -1.4, 3.3],
  [11.2, -0.8, 3.7],
  // On the lip, over the edges of the water, and one in the current that splits it.
  [-3.7, -4.4, 1.05],
  [3.9, -4.7, 1.3],
  [0.75, -4.5, 0.34],
  // Blocks.
  [-5.6, 1.7, 1.35],
  [6.2, 0.9, 1.7],
  [-15.2, -0.4, 2.1],
  [-8.4, -8.8, 1.7],
  [8.8, -9.6, 1.5],
  [16.8, 0.4, 1.8],
  // Stones.
  [-7.7, 4.2, 0.62],
  [-12.1, 3.6, 0.8],
  [8.9, 3.4, 0.8],
  [10.7, 5.2, 0.45],
  [12.9, 2.9, 0.62],
  [-4.2, 4.3, 0.42],
];

export function dressWaters(ctx: SouthCtx): void {
  dressPool(ctx);
  dressBanks(ctx);
  dressHeadland(ctx);
}

/** A boulder on blocked ground. In the sea its cells stay water: the client draws its foot and foam. */
function boulder(ctx: SouthCtx, x: number, z: number, scale: number, turn: number): void {
  const model = scale < 0.62 ? 'rock_small' : 'rock_large';
  const size = model === 'rock_small' ? scale * 2.6 : scale;
  disc(ctx.canvas, x, z, model === 'rock_small' ? 0.45 * size : 1.15 * size);
  ctx.props.push({
    model,
    x: round2(x),
    z: round2(z),
    rotationDeg: Math.round(360 * turn),
    scale: round2(size),
  });
}

/** The rock of the fall, a few stones around the pool and two in it. */
function dressPool(ctx: SouthCtx): void {
  const { x: cx, z: cz, poolRadius } = SILVER_FALLS;
  const centre = cz + 6;
  FALL_ROCKS.forEach(([dx, dz, scale], k) => {
    boulder(ctx, cx + dx, cz + dz, scale, roll(ctx.seed, 'cliff', k, 3));
  });
  for (let k = 0; k < 16; k++) {
    const r = (salt: number) => roll(ctx.seed, 'pool', k, salt);
    // Clusters on both banks, nothing in the mouth of the river or beside the fall itself.
    const side = k % 2 === 0 ? -1 : 1;
    const angle = side * (0.95 + 0.42 * Math.floor(k / 6) + 0.3 * r(0));
    const out = poolRadius + 0.4 + 2.6 * r(1) ** 2;
    const x = cx + Math.sin(angle) * out;
    const z = centre + Math.cos(angle) * out;
    if (ctx.spots.some((spot) => Math.hypot(spot.x - x, spot.z - z) < 4)) continue;
    boulder(ctx, x, z, 0.2 + 0.62 * r(2) ** 2.2, r(3));
  }
  // Two rocks in the pool break the water.
  boulder(ctx, cx - 3.4, centre + 4.2, 0.55, 0.3);
  boulder(ctx, cx + 4.6, centre + 2.2, 0.8, 0.8);
}

/** Reeds and stones along both banks of the river, a landing stage and a boat below the bridge. */
function dressBanks(ctx: SouthCtx): void {
  const { canvas, seed, shape, props } = ctx;
  for (let z = 1078; z < 1398; z += 1.1) {
    for (const side of [-1, 1]) {
      const k = Math.round(z * 10);
      const r = (salt: number) => roll(seed, 'bank', k, salt + (side > 0 ? 50 : 0));
      // Clusters of reeds and stones with open bank between them.
      const cluster = valueNoise(southSeed(seed, 41), side * 40, z, 8.5);
      if (Math.abs(z - 1308) < 5 || cluster < 0.5 || r(0) > 0.35 + 1.4 * (cluster - 0.5)) continue;
      if (side < 0 && Math.abs(z - WASHING_PLACE.z) < 5) continue;
      // The waterline at this z: the last water cell going out from the middle of the river.
      let middle = Number.NaN;
      let best = Infinity;
      for (let x = 626; x <= 662; x += 0.5) {
        const { distance } = shape.river(x, z);
        if (distance < best) [best, middle] = [distance, x];
      }
      let edge = middle;
      while (canvas.ground[canvas.indexAt(edge, z)] === G.water) edge += side * 0.5;
      const kind = r(1);
      if (kind < 0.6) {
        const x = edge - side * (0.2 + 1.1 * r(2));
        props.push({
          model: 'reeds',
          x: round2(x),
          z: round2(z),
          rotationDeg: Math.round(360 * r(3)),
          scale: round2(0.55 + 0.5 * r(4)),
        });
      } else {
        const x = edge + side * (1.7 * r(2) - 0.6);
        if (canvas.ground[canvas.indexAt(x, z)] !== G.water && !ctx.isFree(x, z, 0.5)) continue;
        boulder(ctx, x, z, 0.14 + 0.44 * r(4) ** 2, r(3));
      }
    }
  }
  // The fishermen of Zářečí: planks from the eastern bank and a boat beside them.
  props.push({
    model: 'dock',
    x: 641.4,
    z: 1324,
    rotationDeg: 90,
    width: 2,
    depth: 5,
    height: 0.35,
  });
  props.push({
    model: 'boat',
    style: 'boat_small',
    x: 638.6,
    z: 1328.5,
    rotationDeg: 8,
    width: 1.8,
    depth: 4.6,
    height: 1.2,
  });
}

/** Surf rocks along the cliff of the lighthouse and three stacks farther out. */
function dressHeadland(ctx: SouthCtx): void {
  const { seed, shape } = ctx;
  for (let k = 0; k < 24; k++) {
    const r = (salt: number) => roll(seed, 'surf', k, salt);
    const x = 684 + (k + 0.8 * r(0)) * 2.6;
    const out = 0.4 + 6.5 * r(1) ** 1.6;
    boulder(ctx, x, shape.coast(x) + out, 0.65 + 1.5 * r(2) ** 1.7, r(3));
  }
  // Wet stones along the waterline of the beach and the headland, in handfuls.
  for (let k = 0; k < 64; k++) {
    const r = (salt: number) => roll(seed, 'wrack', k, salt);
    const x = 672 + (k + 0.9 * r(0)) * 1.55;
    if (!Number.isFinite(shape.coast(x)) || valueNoise(southSeed(seed, 45), x, 0, 9) < 0.44)
      continue;
    boulder(ctx, x, shape.coast(x) + 0.2 + 2.6 * r(1) ** 1.5, 0.22 + 0.42 * r(2) ** 1.6, r(3));
  }
  for (const [x, z, scale, turn] of [
    [688, 1470, 3.4, 0.1],
    [694.5, 1474, 2.1, 0.55],
    [727, 1492, 4.2, 0.35],
    [719, 1488, 2.3, 0.8],
    [706, 1504, 2.6, 0.2],
  ] as const) {
    boulder(ctx, x, z, scale, turn);
  }
}
