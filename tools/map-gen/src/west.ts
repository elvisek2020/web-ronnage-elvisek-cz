/**
 * M6.4 painter of Slaniska (docs/milestones/M6.4.md §6): land, ground, the village and the salt works. Called by ./south at
 * fixed places (hooks below); it touches only the west of the coast (x < ~345). Data: ./west-layout.
 *
 * Owner: W1.
 */
import type { GroundType } from '@ronnage/content-schema';
import { distanceToRect, expand, GROUND_INDEX, lerp, smoothstep } from './canvas';
import { inPropFrame } from './decks';
import { build, placeBuilding } from './place-building';
import { campfire, fence, place } from './place-prop';
import type { PropSpec } from './prop-spec';
import { fbm, valueNoise } from './random';
import { facingDeg, type SouthCtx } from './south-canvas';
import { southSeed } from './south-shape';
import { creekDistance } from './west-tides';
import { SALT_HUT, SALT_PANS, SOLNICKY, WEST_BUILDINGS, WRECK, WRECK_HULL } from './west-layout';

const G = GROUND_INDEX;

/** Level of the land (m) before roads, village and hills: flats that hardly rise out of the tide, cut by its creeks. */
export function westLevel(x: number, z: number, seed: number): number {
  const flats = 0.45 + 1.5 * fbm(southSeed(seed, 50), x, z, 90);
  const creek = 0.55 * (1 - smoothstep(creekDistance(x, z, seed) / 9));
  // Low dunes in the north, where the hills run out.
  const dunes = 3.2 * fbm(southSeed(seed, 51), x, z, 70) * Math.max(0, 1 - (z - 1070) / 130);
  return flats + dunes - creek;
}

/** Level places of the slice (exact within the core): the village and the salt works. */
export const WEST_TERRACES = [
  { area: SOLNICKY.rect, level: SOLNICKY.level, core: 3, reach: 70 },
  { area: SALT_PANS.area, level: SALT_PANS.level, core: 4, reach: 60 },
] as const;

/** Sand the sea has piled against the wreck: at least this level (m) along her keel, running out over some metres. */
const DRIFT = { level: 0.42, core: 3, reach: 9 } as const;

/** Beds of the salt pans and the drift round the wreck, after everything else (samples every 4 m). */
export function westBed(h: number, x: number, z: number): number {
  if (Math.hypot(x - WRECK.x, z - WRECK.z) < WRECK.depth / 2 + DRIFT.core + DRIFT.reach) {
    const { u, v } = inPropFrame(WRECK, x, z);
    const off = Math.hypot(u, Math.max(0, Math.abs(v) - WRECK.depth / 2));
    return lerp(h, Math.max(h, DRIFT.level), 1 - smoothstep((off - DRIFT.core) / DRIFT.reach));
  }
  return panAt(x, z, 1.2) ? SALT_PANS.level - SALT_PANS.bed : h;
}

/** Ground of the open land: mud in the creeks, wet sand beside it, white crust beyond, then salt meadow. */
export function westGround(
  x: number,
  z: number,
  seed: number,
  shoreM: number,
  inletM: number,
): GroundType {
  const n = (k: number) => southSeed(seed, k);
  const ragged = valueNoise(n(54), x, z, 6) - 0.5;
  if (shoreM < 14 + 12 * valueNoise(n(52), x, z, 22)) return 'sand';
  if (inletM < 3 + 3 * valueNoise(n(52), x, z, 9)) return 'sand';
  const creek = creekDistance(x, z, seed);
  if (creek < 0.8 * ragged) return 'mud';
  const wet = fbm(n(53), x, z, 46);
  if (creek < 1 + 9 * (wet - 0.35) + 2 * ragged) return 'sand';
  // The crust lies in long sheets where the water stood last, never far from a creek.
  const reach = 1 - smoothstep((creek - 12) / 42);
  const crust = fbm(n(55), x, z, 48) + 0.06 * ragged - (0.71 - 0.17 * reach);
  if (crust > 0) return 'salt';
  if (crust > -0.022) return 'sand';
  // Bare dunes under the hills, fewer and fewer towards the village.
  if (fbm(n(57), x, z, 40) + 0.05 * ragged > 0.5 + (z - 1024) / 520) return 'sand';
  // Puddles of mud in the hollows of the meadow.
  if (fbm(n(58), x, z, 19) + 0.05 * ragged > 0.7) return 'mud';
  return 'grass';
}

/** True inside the water of a pan, `inset` metres from its edge. */
function panAt(x: number, z: number, inset = 0): boolean {
  const { origin, pitch, size, columns, rows } = SALT_PANS;
  const c = Math.floor((x - origin.x) / pitch.x);
  const r = Math.floor((z - origin.z) / pitch.z);
  if (c < 0 || r < 0 || c >= columns || r >= rows) return false;
  const u = x - origin.x - c * pitch.x;
  const v = z - origin.z - r * pitch.z;
  return u >= inset && v >= inset && u < size.x - inset && v < size.z - inset;
}

/** Settlement and salt works, before the roads. */
export function paintWest(ctx: SouthCtx): void {
  const { canvas, props, seed } = ctx;
  canvas.forRect(expand(SOLNICKY.rect, 3), (index, x, z) => {
    if (distanceToRect(SOLNICKY.rect, x, z) > 3 * valueNoise(southSeed(seed, 56), x, z, 5)) return;
    canvas.ground[index] = G.dirt;
    canvas.blocked[index] = 0;
  });
  for (const building of [...WEST_BUILDINGS, SALT_HUT]) placeBuilding(ctx, building);
  const works = SALT_PANS.area;
  canvas.forRect(works, (index, x, z) => {
    const water = panAt(x, z);
    canvas.ground[index] = water ? G.water : G.salt;
    canvas.blocked[index] = water ? 1 : 0;
  });
  const { origin, pitch, size, columns, rows } = SALT_PANS;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < columns; c++) {
      props.push({
        model: 'salt_pan',
        x: origin.x + c * pitch.x + size.x / 2,
        z: origin.z + r * pitch.z + size.z / 2,
        width: size.x,
        depth: size.z,
        height: 0.3,
      });
    }
  }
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

/** Solničky: a square with a fire; what the salters carry, dry and mend stands along the houses. */
const VILLAGE: readonly Piece[] = [
  ['lamp_post', 176.4, 1242.6, 0],
  ['lamp_post', 163.6, 1249.2, 0],
  ['bench', 185.8, 1244.6, 250],
  ['bench', 181.4, 1241.6, SOUTH],
  ['clutter', 161.2, 1229.4, EAST, 'sacks'],
  ['clutter', 161.2, 1235.2, EAST, 'barrels'],
  ['clutter', 160.8, 1240.4, EAST, 'firewood'],
  ['clutter', 162.4, 1255.2, EAST, 'sacks'],
  ['clutter', 170.4, 1260, WEST, 'crates'],
  ['clutter', 177, 1255.6, 190, 'barrels'],
  ['wagon', 187.2, 1254.4, 62, 'handcart'],
  ['wagon', 162.4, 1224.6, 205],
  ['clutter', 165.6, 1229.2, 20, 'sacks'],
  // Drying racks behind the houses, washing between two of them.
  ['net_rack', 184.6, 1229.6, 8],
  ['net_rack', 188.8, 1230.4, 350],
  ['net_rack', 181, 1228.8, 356],
  ['clothes_line', 155.8, 1248.2, 0],
  ['clutter', 187.8, 1233.8, 40, 'nets'],
];

/** The works: tools and sacks on the apron, never on the dykes between the basins. */
const WORKS: readonly Piece[] = [
  ['clutter', 145, 1294.6, WEST, 'sacks'],
  ['clutter', 145.2, 1305, WEST, 'barrels'],
  ['clutter', 147.6, 1295.4, NORTH, 'sacks'],
  ['clutter', 149.8, 1295.4, NORTH, 'crates'],
  ['wagon', 147, 1286.6, 28],
  ['wagon', 146.4, 1264.8, 110, 'handcart'],
  ['clutter', 146.2, 1268.4, WEST, 'sacks'],
  ['bench', 153, 1299.6, EAST],
  ['clutter', 146.4, 1320.4, 60, 'trough'],
];

/** Landmarks and dressing, after the roads. */
export function dressWest(ctx: SouthCtx): void {
  const { props, canvas } = ctx;
  const { x, z, rotationDeg, width, depth, height } = WRECK;
  props.push({ model: 'shipwreck', x, z, rotationDeg, width, depth, height });
  // Blocked = drawn: her hull at the height of a knee.
  canvas.forCircle(x, z, depth / 2 + 1, (index, cx, cz) => {
    const { u, v } = inPropFrame(WRECK, cx, cz);
    if (Math.abs(u) <= hullHalf(v)) build(ctx, index);
  });
  // What the sea brought ashore with her.
  for (const [model, px, pz, turn, style] of [
    ['clutter', 210.4, 1441.6, 35, 'crates'],
    ['clutter', 226.6, 1435.8, 300, 'barrels'],
    ['clutter', 206.6, 1449.8, 80, 'ship_timber'],
    ['clutter', 232.4, 1440.6, 15, 'ropes'],
  ] as readonly Piece[]) {
    place(ctx, model, px, pz, turn, style);
  }

  campfire(ctx, 183.4, 1240.4);
  for (const [model, px, pz, turn, style] of [...VILLAGE, ...WORKS]) {
    place(ctx, model, px, pz, turn, style);
  }
  // A fence of reed against the wind from the flats, open where the way to the works leaves.
  fence(ctx, { x: 149.4, z: 1226 }, { x: 149.4, z: 1238 });
  fence(ctx, { x: 149.4, z: 1249 }, { x: 149.4, z: 1266 });
  fence(ctx, { x: 173, z: 1226.4 }, { x: 192, z: 1226.4 });
  // Stakes show the way over the soft ground to the beach.
  for (const [px, pz] of [
    [175.6, 1330],
    [188.8, 1352],
    [187.6, 1378],
    [203.6, 1402],
    [201.8, 1424],
  ] as const) {
    if (ctx.isFree(px, pz, 0.4)) props.push({ model: 'bollard', x: px, z: pz });
  }
}

/** Half width of the hull of a wreck at the knee, `v` metres along her length; −1 beyond her ends. */
export function hullHalf(v: number): number {
  for (let k = 0; k + 1 < WRECK_HULL.length; k++) {
    const [v0, h0] = WRECK_HULL[k] as readonly [number, number];
    const [v1, h1] = WRECK_HULL[k + 1] as readonly [number, number];
    if (v >= v0 && v <= v1) return lerp(h0, h1, (v - v0) / (v1 - v0));
  }
  return -1;
}
