/**
 * M6.3 art review of Kotvín (docs/milestones/M6.3.md §16): the second layer of small props that makes the
 * town read as lived in: the dressed main street, the walled front yards beside it, the busy quay,
 * bunting, the flower cart and the pigeons, the forecourt of the bridge. Hand placed; everything here
 * is visual except garden walls, trees and boats ashore, which block like the hedges.
 */
import type { PropModel } from '@ronnage/content-schema';
import { rect, type Rect } from './layout';
import { facingDeg, round2, type SouthCtx } from './south-canvas';
import { gardenBed, plantTree } from './south-land';
import { layGoods } from './south-goods';
import type { PropSpec } from './world';

/** Front yards at the corners of Kupecká and Bednářská: their own plan, no random yard props. */
export const CORNER_YARDS: readonly Rect[] = [
  rect(499, 1253, 516, 1263.6),
  rect(499, 1268.4, 516, 1277),
  // The yard behind the inn, along Tkalcovská.
  rect(557.6, 1282.1, 563.6, 1304.4),
];

export type AddProp = (
  ctx: SouthCtx,
  model: PropModel,
  x: number,
  z: number,
  rotationDeg?: number,
  extra?: Partial<PropSpec>,
) => void;

const EAST = facingDeg(1, 0);
const WEST = facingDeg(-1, 0);
const NORTH = facingDeg(0, -1);
const SOUTH = facingDeg(0, 1);

/** Before the random yards and streets, so they keep out of the way. */
export function dressFirst(ctx: SouthCtx, add: AddProp): void {
  layGoods(ctx);
  squareFronts(ctx, add);
  cornerYards(ctx, add);
  boatsAshore(ctx);
}

/** After everything that blocks. */
export function dressLively(ctx: SouthCtx, add: AddProp): void {
  mainStreet(ctx, add);
  marketLife(ctx, add);
  quayClusters(ctx, add);
  bridgeForecourt(ctx, add);
}

/** A garden wall a → b along one axis, 0.6 m wide, in pieces of about 4 m. */
function gardenWall(ctx: SouthCtx, x0: number, z0: number, x1: number, z1: number): void {
  const alongX = Math.abs(x1 - x0) >= Math.abs(z1 - z0);
  const length = alongX ? x1 - x0 : z1 - z0;
  const count = Math.max(1, Math.round(length / 4.4));
  for (let k = 0; k < count; k++) {
    const mid = ((k + 0.5) / count) * length;
    const x = alongX ? x0 + mid : x0;
    const z = alongX ? z0 : z0 + mid;
    const half = length / count / 2;
    const area = alongX
      ? rect(x - half, z - 0.3, x + half, z + 0.3)
      : rect(x - 0.3, z - half, x + 0.3, z + half);
    if (!ctx.isFreeRect(area, 0)) continue;
    ctx.canvas.paint(area, null, 1);
    ctx.props.push({
      model: 'hedge',
      style: 'stone_base',
      x: round2(x),
      z: round2(z),
      ...(alongX ? {} : { rotationDeg: 90 }),
      width: round2(2 * half),
      depth: 0.6,
      height: 0.85,
    });
  }
}

function cornerYards(ctx: SouthCtx, add: AddProp): void {
  // Beside the town hall: a wall with a gate, a big oak over it, flowers and a bench.
  gardenWall(ctx, 501, 1269.3, 515.3, 1269.3);
  gardenWall(ctx, 515.3, 1269.6, 515.3, 1272.2);
  gardenWall(ctx, 515.3, 1274, 515.3, 1276.6);
  plantTree(ctx, 'tree_oak', 511.5, 1272.4, 0.98);
  plantTree(ctx, 'tree_birch', 503.4, 1274, 0.72);
  gardenBed(ctx, 508.2, 1275.4, 4, 1.3, 'flowers');
  add(ctx, 'bench', 508, 1271.2, SOUTH);
  // North of Bednářská: the garden of h005.
  gardenWall(ctx, 509.5, 1262.8, 515.3, 1262.8);
  gardenWall(ctx, 515.3, 1254, 515.3, 1257.4);
  gardenWall(ctx, 515.3, 1259.2, 515.3, 1262.5);
  // Two cats sleep on the copings in the sun.
  for (const [x, z] of [
    [512.2, 1262.8],
    [505.6, 1269.3],
  ] as const) {
    ctx.props.push({ model: 'clutter', style: 'cat', x, z });
  }
  plantTree(ctx, 'tree_oak', 511.8, 1259.6, 0.82);
  gardenBed(ctx, 512.4, 1255.4, 3.6, 1.3, 'flowers');
  innYard(ctx, add);
}

/** A stone tub with a clipped bush and flowers (blocked). */
function tub(ctx: SouthCtx, x: number, z: number, size = 1): void {
  const area = rect(x - size / 2, z - size / 2, x + size / 2, z + size / 2);
  if (!ctx.isFreeRect(area, 0)) return;
  ctx.canvas.paint(area, null, 1);
  ctx.props.push({ model: 'planter', x, z, width: size, depth: size });
}

/** The houses on the square stand on its paving: stone tubs at their corners, the inn has a garden. */
function squareFronts(ctx: SouthCtx, add: AddProp): void {
  // North: the joint of h014 and h015 and their outer corner.
  tub(ctx, 533, 1284.1);
  tub(ctx, 525.1, 1284.1, 0.9);
  tub(ctx, 540.3, 1284.1, 0.9);
  // The garden of the inn: a low wall with a gate, the arbours (./south-goods), a trough, barrels.
  gardenWall(ctx, 543.4, 1282.3, 543.4, 1285.2);
  gardenWall(ctx, 543.4, 1287.4, 543.4, 1289.3);
  tub(ctx, 556.8, 1283.2);
  tub(ctx, 556.8, 1288.6, 0.9);
  add(ctx, 'clutter', 541.4, 1287.8, SOUTH, { style: 'trough' });
  add(ctx, 'clutter', 554.4, 1288.8, NORTH, { style: 'barrels' });
  add(ctx, 'clutter', 545, 1288.8, NORTH, { style: 'crates' });
  // South: a wall closes the gap between h040 and h041, another one the yard of the smithy.
  gardenWall(ctx, 535.2, 1334, 538.3, 1334);
  tub(ctx, 534.4, 1332.9, 0.9);
  tub(ctx, 539.2, 1331.9, 0.9);
  tub(ctx, 525.3, 1332.9, 0.9);
  gardenWall(ctx, 497.4, 1331.3, 501.4, 1331.3);
  gardenWall(ctx, 503.6, 1331.3, 507.3, 1331.3);
  add(ctx, 'bench', 505.6, 1330.4, NORTH);
}

/** Behind the inn: a wall with a gate closes the yard towards Tkalcovská, so the lane has two sides. */
function innYard(ctx: SouthCtx, add: AddProp): void {
  gardenWall(ctx, 563, 1282.6, 563, 1287.2);
  gardenWall(ctx, 563, 1289.6, 563, 1303.6);
  gardenWall(ctx, 558.4, 1303.9, 562.7, 1303.9);
  plantTree(ctx, 'tree_oak', 560.3, 1291.6, 0.86);
  plantTree(ctx, 'tree_birch', 560.6, 1301.2, 0.62);
  gardenBed(ctx, 560.4, 1296.4, 3.4, 1.5, 'cabbage');
  add(ctx, 'clutter', 561.2, 1283.1, SOUTH, { style: 'firewood' });
  add(ctx, 'clutter', 559.4, 1283.2, SOUTH, { style: 'barrels' });
  add(ctx, 'wagon', 561.6, 1286, 24, { style: 'handcart' });
  add(ctx, 'clutter', 558.4, 1299, EAST, { style: 'firewood' });
}

/** What blocks on the quay: tubs of flowers and boats turned over for tarring on their trestles. */
function boatsAshore(ctx: SouthCtx): void {
  // Tubs of flowers beside the benches of the harbour office.
  for (const x of [527, 530.8, 534.6]) {
    const area = rect(x - 0.45, 1400.1, x + 0.45, 1401);
    if (!ctx.isFreeRect(area, 0)) continue;
    ctx.canvas.paint(area, null, 1);
    ctx.props.push({ model: 'planter', x, z: 1400.55, width: 0.9, depth: 0.9 });
  }
  for (const [x, z, rotationDeg] of [
    [499.6, 1397.6, 96],
    [541.2, 1399.6, 82],
    [604, 1393.4, 14],
  ] as const) {
    const along = rotationDeg > 45;
    const area = along
      ? rect(x - 2.6, z - 1, x + 2.6, z + 1)
      : rect(x - 1, z - 2.6, x + 1, z + 2.6);
    if (!ctx.isFreeRect(area, 0.3)) continue;
    ctx.canvas.paint(area, null, 1);
    ctx.props.push({
      model: 'boat',
      style: 'boat_upturned',
      x,
      z,
      rotationDeg,
      width: 1.8,
      depth: 5,
      height: 1.2,
    });
  }
}

/** A line of bunting between two house walls (points on the walls), `height` above the street. */
function bunting(
  ctx: SouthCtx,
  a: readonly [number, number],
  b: readonly [number, number],
  height: number,
): void {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  ctx.props.push({
    model: 'clothes_line',
    style: 'pennants',
    x: round2((a[0] + b[0]) / 2),
    z: round2((a[1] + b[1]) / 2),
    rotationDeg: facingDeg(-dz, dx),
    width: round2(Math.hypot(dx, dz)),
    height,
  });
}

function mainStreet(ctx: SouthCtx, add: AddProp): void {
  // From wall to wall over Kupecká and Přístavní.
  bunting(ctx, [515.4, 1247.6], [526.6, 1246.6], 5.2);
  bunting(ctx, [514.4, 1277.6], [524.6, 1266.6], 6.2);
  bunting(ctx, [514.4, 1281.6], [524.6, 1281.2], 5.8);
  for (const [model, x, z, rotationDeg, style] of [
    // East side: h008 and h014.
    ['clutter', 523.8, 1259.9, WEST, 'barrels'],
    ['bench', 523.9, 1262.2, WEST, undefined],
    ['clutter', 523.8, 1266.6, WEST, 'crates'],
    ['clutter', 523.8, 1275.6, WEST, 'sacks'],
    ['clutter', 523.8, 1282, WEST, 'barrels'],
    ['wagon', 526.6, 1256.6, 118, 'handcart'],
    // West side: h005, the garden walls, the gable of the town hall.
    ['clutter', 516.2, 1245.6, EAST, 'crates'],
    ['bench', 516.1, 1249.4, EAST, undefined],
    ['clutter', 516.2, 1252, EAST, 'sacks'],
    ['bench', 516.1, 1282.6, EAST, undefined],
    ['clutter', 515.4, 1279, EAST, 'barrels'],
    ['clutter', 515.4, 1286.6, EAST, 'crates'],
  ] as const) {
    add(ctx, model, x, z, rotationDeg, style ? { style } : {});
  }
  // Two more lanes with washing out.
  add(ctx, 'clothes_line', 483, 1372, 0, { width: 6 });
  add(ctx, 'clothes_line', 559, 1361, 0, { width: 6 });
}

function marketLife(ctx: SouthCtx, add: AddProp): void {
  add(ctx, 'wagon', 517.4, 1301.4, 205, { style: 'flowers' });
  add(ctx, 'clutter', 514.8, 1307.4, 30, { style: 'pigeons' });
  add(ctx, 'clutter', 525.6, 1303.2, 140, { style: 'pigeons' });
  // Cut flowers at the yard wall behind the north gate.
  add(ctx, 'wagon', 516.7, 1260.6, 168, { style: 'flowers' });
  add(ctx, 'clutter', 508.4, 1311, 0, { style: 'crates' });
  add(ctx, 'clutter', 534.6, 1296.4, 40, { style: 'crates' });
  add(ctx, 'clutter', 525.8, 1314.8, 90, { style: 'sacks' });
  // Trees on the edges of the square.
  for (const [model, x, z, scale] of [
    ['tree_oak', 498.2, 1290.2, 0.74],
    ['tree_oak', 539.6, 1302.2, 0.72],
  ] as const) {
    plantTree(ctx, model, x, z, scale);
  }
}

/**
 * Working places with open paving between them: things stand shoulder to shoulder, so every place says
 * what is done there, also from above. The walk along the houses (z 1391–1396) stays free.
 */
function quayClusters(ctx: SouthCtx, add: AddProp): void {
  type Entry = readonly [
    model: 'clutter' | 'wagon' | 'net_rack' | 'bench',
    x: number,
    z: number,
    rotationDeg: number,
    style?: PropSpec['style'],
  ];
  const clusters: readonly (readonly Entry[])[] = [
    // The doors of Sklad I and II: one pile at the wall between them.
    [
      ['clutter', 457.4, 1389.8, SOUTH, 'crates'],
      ['clutter', 459.4, 1390.1, 12, 'barrels'],
      ['clutter', 461.2, 1389.9, SOUTH, 'sacks'],
      ['clutter', 471.8, 1389.8, SOUTH, 'barrels'],
      ['clutter', 473.6, 1390.3, 24, 'crates'],
    ],
    // Sea marks and cable at the western end.
    [
      ['clutter', 450.2, 1400.6, 0, 'buoys'],
      ['clutter', 452.2, 1401.2, 200, 'ropes'],
      ['clutter', 449, 1398.8, 60, 'buoys'],
      ['clutter', 452.4, 1399.2, 300, 'nets'],
    ],
    // Freight of the western pier: covered stacks on both sides of its head.
    [
      ['clutter', 478.2, 1400.4, 90, 'cargo'],
      ['clutter', 463.6, 1401.4, 90, 'cargo'],
      ['clutter', 460.2, 1400.8, 90, 'barrels'],
      ['wagon', 465, 1397.2, 262],
      ['clutter', 457.4, 1398.8, 30, 'sacks'],
      ['clutter', 460.6, 1398.6, 350, 'crates'],
    ],
    // The crane unloads the boat at the quay into a wagon.
    [
      ['wagon', 483.2, 1398.4, 78],
      ['clutter', 484.4, 1401.7, 20, 'crates'],
      ['clutter', 486.4, 1398.9, 200, 'sacks'],
      ['clutter', 491.4, 1399.6, 8, 'cargo'],
      ['clutter', 491.6, 1401.8, 30, 'crates'],
      ['clutter', 493.6, 1401.6, 110, 'barrels'],
      ['clutter', 494.6, 1399.8, 75, 'crates'],
    ],
    // Nets and the catch, west of the middle pier, a hull and carts between them and the houses.
    [
      ['clutter', 505.4, 1394.6, 90, 'nets'],
      ['wagon', 509.4, 1394.8, 62],
      ['clutter', 511.8, 1396.2, 200, 'barrels'],
      ['clutter', 507.4, 1395.6, 20, 'fish'],
      ['net_rack', 503.4, 1398, 4],
      ['net_rack', 507.6, 1397.6, 352],
      ['clutter', 502.4, 1400.4, 20, 'fish'],
      ['clutter', 504.6, 1400.2, 190, 'nets'],
      ['clutter', 506.8, 1400.4, 250, 'fish'],
      ['clutter', 509, 1400, 300, 'nets'],
      ['bench', 505.6, 1402.2, NORTH],
    ],
    // Freight of the middle pier.
    [
      ['wagon', 526.2, 1397.4, 70, 'handcart'],
      ['clutter', 528.2, 1398.6, 30, 'crates'],
      ['clutter', 511.4, 1401.2, 90, 'cargo'],
      ['clutter', 522, 1401.4, 90, 'cargo'],
      ['clutter', 524, 1400.2, 45, 'crates'],
      ['clutter', 524.2, 1402.2, 80, 'ropes'],
    ],
    // In front of the harbour office: a place to sit and watch the ships.
    [
      ['bench', 529, 1400.6, SOUTH],
      ['bench', 532.6, 1400.6, SOUTH],
      ['clutter', 527.4, 1396.6, 45, 'pigeons'],
      ['clutter', 538.9, 1389.8, SOUTH, 'barrels'],
    ],
    // The boat builder: a hull on trestles, timber, firewood for the tar.
    [
      ['clutter', 540.6, 1396.4, 6, 'ship_timber'],
      ['clutter', 544.6, 1396.8, 352, 'firewood'],
      ['clutter', 546, 1399, 40, 'barrels'],
      ['clutter', 545.6, 1401.4, 250, 'ropes'],
      ['clutter', 549.4, 1400.6, 30, 'buoys'],
      ['net_rack', 551.4, 1398.6, 350],
      ['clutter', 549.4, 1396.6, 70, 'barrels'],
      ['wagon', 547.4, 1394.4, 285, 'handcart'],
    ],
    // The door of Sklad III, freight of the eastern pier.
    [
      ['clutter', 562.9, 1389.8, SOUTH, 'crates'],
      ['clutter', 564.8, 1390.1, 340, 'sacks'],
      ['clutter', 574.4, 1389.8, SOUTH, 'barrels'],
      ['clutter', 576.2, 1390.3, 30, 'crates'],
      ['clutter', 554.4, 1401.4, 90, 'cargo'],
      ['clutter', 565.6, 1401.4, 90, 'cargo'],
    ],
    // Fish market.
    [
      ['clutter', 568.6, 1399.2, 90, 'fish'],
      ['clutter', 575.9, 1399.3, 0, 'fish'],
      ['clutter', 583.9, 1399.3, 180, 'fish'],
      ['clutter', 591.6, 1399, 270, 'fish'],
      ['clutter', 593.4, 1400.4, 200, 'crates'],
      ['clutter', 575.4, 1397.2, 20, 'crates'],
      ['clutter', 584.4, 1397, 330, 'sacks'],
    ],
    // Drying racks and a second hull under the eastern tower.
    [
      ['net_rack', 600.4, 1400.6, 0],
      ['net_rack', 604.6, 1400.2, 8],
      ['clutter', 602.6, 1398.6, 120, 'nets'],
      ['clutter', 598.6, 1398.8, 60, 'nets'],
      ['clutter', 606.8, 1396.6, 200, 'ropes'],
      ['clutter', 601.6, 1391.6, 90, 'barrels'],
    ],
    // The mouth of Přístavní and the ends of the piers.
    [
      ['clutter', 509.6, 1390, SOUTH, 'crates'],
      ['clutter', 507.8, 1389.9, SOUTH, 'sacks'],
      ['clutter', 513.95, 1437, 20, 'ropes'],
      ['clutter', 518.3, 1437.1, 200, 'nets'],
      ['clutter', 470.2, 1430.6, 90, 'fish'],
      ['clutter', 562.1, 1431.4, 270, 'nets'],
    ],
  ];
  for (const [model, x, z, rotationDeg, style] of clusters.flat()) {
    // A covered stack is as big as a wagon.
    const size = style === 'cargo' ? { width: 2.6, depth: 1.5 } : {};
    add(ctx, model, x, z, rotationDeg, style ? { style, ...size } : {});
  }
}

/** Zářečí end of the bridge: carts wait, horses drink. */
function bridgeForecourt(ctx: SouthCtx, add: AddProp): void {
  add(ctx, 'wagon', 656.2, 1303.4, 108, { style: 'handcart' });
  add(ctx, 'clutter', 653.4, 1302.6, 160, { style: 'barrels' });
  add(ctx, 'clutter', 654.6, 1313.2, 185, { style: 'trough' });
  add(ctx, 'bench', 657.8, 1313, NORTH);
  add(ctx, 'clutter', 661, 1312.6, 200, { style: 'crates' });
  gardenBed(ctx, 657, 1300.9, 4, 1.2, 'flowers');
  gardenBed(ctx, 655.6, 1315.4, 4, 1.2, 'flowers');
}
