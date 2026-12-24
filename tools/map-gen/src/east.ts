/**
 * M6.4 painter of Vraní útesy (docs/milestones/M6.4.md §7): land, ground, the hamlet and the ring of stones. Called by ./south
 * at fixed places (hooks below); it touches only the east of the coast (x > ~735). Data: ./east-layout.
 *
 * Owner: W1.
 */
import type { GroundType } from '@ronnage/content-schema';
import { distanceToRect, expand, GROUND_INDEX, nearestOnPolyline, smoothstep } from './canvas';
import {
  BASALT_STEPS,
  CLIFF_CAMP,
  EAST_BUILDINGS,
  EAST_ROADS,
  EAST_WAYSTONES,
  PODMAJACI,
  RAVEN_RING,
  STORM_GROUND,
} from './east-layout';
import { hillHeight } from './hill-shape';
import { rect } from './layout';
import { PASS_ROADS_SOUTH } from './pass-roads';
import { placeBuilding } from './place-building';
import { campfire, gardenWall, place } from './place-prop';
import { fbm, valueNoise } from './random';
import type { PropSpec } from './prop-spec';
import { disc, facingDeg, round2, type SouthCtx } from './south-canvas';
import { southSeed } from './south-shape';

const G = GROUND_INDEX;

/** Level of the land (m) before roads, hamlet and hills: a windy plateau that climbs to the east. */
export function eastLevel(x: number, z: number, seed: number): number {
  const climb = smoothstep((x - 760) / 150);
  // The ash country lies higher: its edge comes down over a long slope.
  const apron = 7.5 * (1 - climb * 0.6) * (1 - smoothstep((z - 1050) / 210));
  return (
    6 +
    apron +
    6 * climb +
    9 * climb * fbm(southSeed(seed, 60), x, z, 150) +
    2.5 * fbm(southSeed(seed, 61), x, z, 60)
  );
}

/** Height (m) of the basalt steps, raised after everything else: they keep off roads, stones and the hamlet. */
export function eastSteps(x: number, z: number, seed: number): number {
  if (x < 770) return 0;
  const step = hillHeight(BASALT_STEPS, x, z, (k) => southSeed(seed, 80 + k));
  if (step === 0) return 0;
  let clear = distanceToRect(PODMAJACI.rect, x, z) - 4;
  for (const { points } of [...EAST_ROADS, ...PASS_ROADS_SOUTH]) {
    clear = Math.min(clear, nearestOnPolyline(points, x, z).distance - 5);
  }
  for (const stone of EAST_WAYSTONES) {
    clear = Math.min(clear, Math.hypot(x - stone.x, z - stone.z) - 10);
  }
  return step * smoothstep(clear / 22);
}

/** Level places of the slice (exact within the core). */
export const EAST_TERRACES = [
  { area: PODMAJACI.rect, level: PODMAJACI.level, core: 3, reach: 80 },
] as const;

/** Ground of the open land: broad backs of grass, heather on the heights, bare rock towards the cliffs, a few woods. */
export function eastGround(x: number, z: number, seed: number, shoreM: number): GroundType {
  const n = (k: number) => southSeed(seed, k);
  const ragged = 0.05 * (valueNoise(n(66), x, z, 6) - 0.5);
  // Wind and spray keep the edge bare.
  const edge = 1 - smoothstep((shoreM - 8) / 46);
  if (fbm(n(62), x, z, 58) + ragged > 0.69 - 0.24 * edge) return 'rock';
  if (fbm(n(63), x, z, 66) + ragged > 0.63 + 0.3 * edge) return 'forest';
  if (fbm(n(64), x, z, 60) + ragged > 0.6 - 0.05 * edge) return 'heath';
  return 'grass';
}

/** The hamlet, before the roads. */
export function paintEast(ctx: SouthCtx): void {
  const { canvas, seed } = ctx;
  canvas.forRect(expand(PODMAJACI.rect, 3), (index, x, z) => {
    if (distanceToRect(PODMAJACI.rect, x, z) > 3 * valueNoise(southSeed(seed, 65), x, z, 5)) return;
    canvas.ground[index] = G.dirt;
    canvas.blocked[index] = 0;
  });
  for (const building of EAST_BUILDINGS) placeBuilding(ctx, building);
}

const [NORTH, SOUTH, EAST, WEST] = [
  facingDeg(0, -1),
  facingDeg(0, 1),
  facingDeg(1, 0),
  facingDeg(-1, 0),
] as const;

type Piece = readonly [
  model: 'clutter' | 'wagon' | 'net_rack' | 'bench' | 'lamp_post' | 'clothes_line',
  x: number,
  z: number,
  rotationDeg: number,
  style?: PropSpec['style'],
];

/** Podmajáčí: boats on props, nets in the wind, a wall on the side the storms come from. */
const HAMLET: readonly Piece[] = [
  ['lamp_post', 788.4, 1349.6, 0],
  ['lamp_post', 777, 1368.6, 0],
  ['net_rack', 795.4, 1341.4, 4],
  ['net_rack', 799.8, 1342, 352],
  ['net_rack', 802.6, 1346, 84],
  ['clutter', 797.6, 1343.6, 30, 'nets'],
  ['clutter', 791.6, 1342.2, 200, 'fish'],
  ['clutter', 776.2, 1343.6, EAST, 'barrels'],
  ['clutter', 776.2, 1348.6, EAST, 'firewood'],
  ['clutter', 775.2, 1355, EAST, 'crates'],
  ['clutter', 775.2, 1360.6, EAST, 'sacks'],
  ['clutter', 780.2, 1370.4, 200, 'ropes'],
  ['clutter', 792.8, 1371, 10, 'buoys'],
  ['clutter', 792.8, 1368.8, NORTH, 'nets'],
  ['clutter', 803.4, 1369.6, 60, 'barrels'],
  ['bench', 793.4, 1356.6, WEST],
  ['wagon', 799.4, 1357.4, 196, 'handcart'],
  ['clothes_line', 769.4, 1366.6, 0],
];
const HULLS: readonly (readonly [x: number, z: number, rotationDeg: number])[] = [
  [770, 1336.4, 82],
  [805.2, 1352, 6],
];

const CAMP: readonly Piece[] = [
  ['bench', 906.6, 1251.4, 230],
  ['clutter', 901.4, 1247.8, 90, 'crates'],
  ['clutter', 897.8, 1250, 40, 'sacks'],
  ['clutter', 905.6, 1254.4, SOUTH, 'firewood'],
  ['lamp_post', 908.4, 1247.4, 0],
];

/** Landmarks and dressing, after the roads. */
export function dressEast(ctx: SouthCtx): void {
  const { canvas, props, seed } = ctx;
  for (let k = 0; k < RAVEN_RING.stones; k++) {
    const angle = ((k + 0.35) * 2 * Math.PI) / RAVEN_RING.stones;
    const x = round2(RAVEN_RING.x + RAVEN_RING.radius * Math.cos(angle));
    const z = round2(RAVEN_RING.z + RAVEN_RING.radius * Math.sin(angle));
    const scale = round2(1.5 + 0.25 * (k % 3));
    props.push({ model: 'standing_stone', x, z, rotationDeg: (k * 71) % 360, scale });
    disc(canvas, x, z, 0.6 * scale);
  }
  // Nothing grows in the middle of the ring, and lightning keeps the cape bare.
  patch(ctx, RAVEN_RING.x, RAVEN_RING.z, 6.5, 'heath');
  patch(ctx, RAVEN_RING.x, RAVEN_RING.z, 3, 'rock');
  patch(ctx, STORM_GROUND.x, STORM_GROUND.z, STORM_GROUND.radius, 'ash');

  for (const [x, z, rotationDeg] of HULLS) {
    const across = rotationDeg > 45;
    const area = across
      ? rect(x - 2.6, z - 1, x + 2.6, z + 1)
      : rect(x - 1, z - 2.6, x + 1, z + 2.6);
    if (!ctx.isFreeRect(area, 0.3)) continue;
    canvas.paint(area, null, 1);
    props.push({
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
  for (const [model, x, z, turn, style] of HAMLET) place(ctx, model, x, z, turn, style);
  // Low walls of field stone against the wind; gaps where the ways leave.
  gardenWall(ctx, 789.6, 1337.2, 806.6, 1337.2);
  gardenWall(ctx, 806.9, 1337.6, 806.9, 1359);
  gardenWall(ctx, 806.9, 1369.6, 806.9, 1382);
  gardenWall(ctx, 767, 1382.3, 806.6, 1382.3);

  patch(ctx, CLIFF_CAMP.fire.x - 2.4, CLIFF_CAMP.fire.z, 5, 'dirt');
  for (const tent of CLIFF_CAMP.tents) {
    canvas.forRect(tent, (index) => {
      canvas.blocked[index] = 1;
    });
    props.push({
      model: 'tent',
      x: (tent.x0 + tent.x1) / 2,
      z: (tent.z0 + tent.z1) / 2,
      width: round2(tent.x1 - tent.x0),
      depth: round2(tent.z1 - tent.z0),
      height: 2.4,
      rect: true,
    });
  }
  campfire(ctx, CLIFF_CAMP.fire.x, CLIFF_CAMP.fire.z);
  for (const [model, x, z, turn, style] of CAMP) place(ctx, model, x, z, turn, style);

  // Trees the lightning split, at the edge of the cape.
  for (let k = 0; k < 9; k++) {
    const angle = 0.4 + k * 0.7 + 0.3 * valueNoise(southSeed(seed, 68), k * 9, 0, 5);
    const far = STORM_GROUND.clear + 2 + 6 * valueNoise(southSeed(seed, 69), k * 9, 0, 5);
    const x = round2(STORM_GROUND.x + far * Math.cos(angle));
    const z = round2(STORM_GROUND.z + far * Math.sin(angle));
    if (!ctx.isFree(x, z, 1.2)) continue;
    props.push({
      model: 'tree_dead',
      x,
      z,
      rotationDeg: (k * 97) % 360,
      scale: round2(0.9 + 0.12 * (k % 4)),
    });
    disc(canvas, x, z, 0.5);
  }
}

/** Ground of one kind with a frayed edge; it covers neither roads nor what is built. */
function patch(ctx: SouthCtx, x: number, z: number, radius: number, ground: GroundType): void {
  const { canvas, seed, built } = ctx;
  const natural = new Set<number>([G.grass, G.forest, G.heath, G.rock, G.dirt, G.ash]);
  canvas.forCircle(x, z, radius, (index, cx, cz) => {
    if (built[index] || !natural.has(canvas.ground[index] as number)) return;
    const d = Math.hypot(cx - x, cz - z);
    if (d < radius * (0.72 + 0.28 * valueNoise(southSeed(seed, 65), cx, cz, 4))) {
      canvas.ground[index] = G[ground];
    }
  });
}
