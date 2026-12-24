/**
 * M6.4 (docs/milestones/M6.4.md §3.3): where the old regions end and the coast begins. The two interlock in broad tongues: alder
 * wood, barrow heath and ash run out over the backs of Hraniční vrchy down to z ~1120, salt meadow and grass come up
 * the passes to z ~950, islands of one lie in the other. Nothing of it follows z 1024, where the generator changes hands: the
 * old half (./world) and the coast (./south-land) both ask here.
 *
 * Pure functions of the seed with their own streams (`hashInts(seed, 990 + k)`).
 */
import type { Biome, GroundType } from '@ronnage/content-schema';
import {
  groveCore,
  groveDensity,
  SCATTER_CLEARINGS,
  SCATTER_SEED,
  scatterCleared,
} from '@ronnage/shared';
import { borderHillAdd, eastBorder, westBorder } from './border-hills';
import { distanceToRect, smoothstep } from './canvas';
import { eastGround } from './east';
import { rect, type Rect } from './layout';
import { fbm, hashInts, valueNoise } from './random';
import { warpedBiomeAt } from './regions';
import { southSeed } from './south-shape';
import { westGround } from './west';
import { inletDistance } from './west-tides';

/** The three regions of the coast. */
export type CoastBiome = Extract<Biome, 'salt_flats' | 'harbor_vale' | 'crow_cliffs'>;

/** Between these lines (m) the regions meet; north of the first there is only old land, south of the second none. */
export const JOIN_BAND_Z: readonly [number, number] = [932, 1160];

/** The border before its noise, west to east: [x, z]. High z = a tongue of the old land, low z = one of the coast. */
const JOIN_LINE: readonly (readonly [number, number])[] = [
  [0, 1022],
  [48, 1002],
  [88, 990],
  [112, 974],
  [136, 958], // salt and sand blown up Olšový průlaz
  [154, 978],
  [176, 1060],
  [214, 1118], // alder wood down the back of Olšový vrch
  [242, 1104],
  [264, 1050],
  [290, 970], // salt meadow round Zmijí kopec
  [312, 992],
  [340, 1022],
  [354, 1000],
  [382, 1070],
  [408, 1026], // barrow grass over Liščí hřbet
  [432, 1084],
  [456, 1104],
  [478, 1040],
  [500, 960], // meadow up Kupecká soutěska
  [520, 990],
  [540, 1054],
  [564, 1078], // heath behind Mohylový vrch
  [588, 1040],
  [616, 978],
  [644, 958], // the grass of the young Stříbrnice
  [664, 984],
  [688, 1052],
  [718, 1084], // ash over Struskový kopec
  [748, 1056],
  [768, 1040],
  [784, 1000],
  [806, 992],
  [830, 964], // grass up Popelný průsmyk
  [850, 1010],
  [872, 1082],
  [900, 1124], // ash round Havraní vrch
  [928, 1108],
  [950, 1024],
  [966, 1004],
  [990, 1056],
  [1024, 1076],
];

/**
 * Groups of creatures near the line live in their own region (centre, radius; M4.18 and M6.4, content/zones): the border
 * goes round them. `coast` = theirs is a region of the coast.
 */
const HOMES: readonly (readonly [x: number, z: number, radius: number, coast: boolean])[] = [
  [48, 942, 10, false],
  [92, 962, 12, false],
  [320, 968, 12, false],
  [490, 926, 12, false],
  [524, 956, 12, false],
  [560, 980, 12, false], // Zapomenutá mohyla
  [596, 980, 12, false],
  [610, 926, 12, false],
  [676, 978, 10, false],
  [872, 986, 12, false],
  [926, 971, 12, false],
  [980, 980, 12, false],
  [59, 1051, 12, true],
  [117, 1049, 12, true],
  [176, 1108, 12, true],
  [273, 1040, 12, true],
  [293, 1096, 12, true],
  [350, 1040, 12, true],
  [775, 1057, 12, true],
  [795, 1109, 12, true],
  [850, 1072, 12, true],
  [960, 1058, 12, true],
];
const HOME_AREAS: readonly (readonly [area: Rect, coast: boolean])[] = [
  [rect(160, 900, 262, 984), false], // alder_wood_2
  [rect(380, 930, 460, 990), false], // barrow_vale_4
  [rect(690, 952, 800, 994), false], // ash_waste_4
  [rect(38, 1112, 114, 1172), true], // salt_flats_1
  [rect(212, 1130, 290, 1190), true], // salt_flats_2
  [rect(360, 1084, 440, 1150), true], // harbor_vale_1
  [rect(556, 1086, 612, 1182), true], // harbor_vale_2
  [rect(672, 1094, 732, 1182), true], // harbor_vale_4
  [rect(874, 1132, 950, 1192), true], // crow_cliffs_1
];
/** How far (m) from its edge a home bends the border. */
const HOME_REACH_M = 16;

/** A patch of the other region may lie this far (m) from the border. */
const PATCH_M = 62;

function lineAt(x: number): number {
  for (let k = 0; k + 1 < JOIN_LINE.length; k++) {
    const [x0, z0] = JOIN_LINE[k] as readonly [number, number];
    const [x1, z1] = JOIN_LINE[k + 1] as readonly [number, number];
    if (x <= x1) return z0 + (z1 - z0) * Math.max(0, (x - x0) / (x1 - x0));
  }
  return (JOIN_LINE[JOIN_LINE.length - 1] as readonly [number, number])[1];
}

/** Metres past the border at (x, z): > 0 on the coast, < 0 in the old land. Not a distance, but it changes evenly. */
export function pastJoin(x: number, z: number, seed: number): number {
  if (z <= JOIN_BAND_Z[0]) return -100;
  if (z >= JOIN_BAND_Z[1]) return 100;
  const n = (k: number, scale: number) => 2 * valueNoise(hashInts(seed, 990 + k), x, z, scale) - 1;
  let past = z - lineAt(x + 17 * n(0, 43)) + 15 * n(1, 58) + 7 * n(2, 17) + 26 * n(3, 27);
  // Patches of the neighbour 15 to 40 m wide lie on both sides of it.
  const patch = n(4, 34);
  past += Math.sign(patch) * PATCH_M * smoothstep((Math.abs(patch) - 0.42) / 0.34);
  const home = (outside: number, coast: boolean) => {
    if (outside >= HOME_REACH_M) return;
    const pull = 90 * (1 - smoothstep(outside / HOME_REACH_M));
    past += coast ? pull : -pull;
  };
  for (const [cx, cz, radius, coast] of HOMES) home(Math.hypot(x - cx, z - cz) - radius, coast);
  for (const [area, coast] of HOME_AREAS) home(distanceToRect(area, x, z), coast);
  // Nothing sticks out of the band.
  const near = 14;
  past -= 60 * (1 - smoothstep((z - JOIN_BAND_Z[0]) / near));
  past += 60 * (1 - smoothstep((JOIN_BAND_Z[1] - z) / near));
  return past;
}

/** The region of the coast at (x, z), null in the old land. */
export function coastRegionAt(x: number, z: number, seed: number): CoastBiome | null {
  if (pastJoin(x, z, seed) < 0) return null;
  if (x < westBorder(z, seed)) return 'salt_flats';
  return x < eastBorder(z, seed) ? 'harbor_vale' : 'crow_cliffs';
}

/** Region of a point of the whole land outside the valley. */
export const landBiomeAt = (x: number, z: number, seed: number): Biome =>
  coastRegionAt(x, z, seed) ?? warpedBiomeAt(x, z, seed);

/** Woods climb the feet of the hills on the side of the meadows from this height on (m). */
const WOODED_HILL_M = 1.6;

/** No tide and no crust of salt above this height of a hill (m). */
const DRY_HILL_M = 1.7;

/** Natural ground of a region of the coast, without the beach of Kotvín (./south-land). `shoreZ` = the sea at x. */
export function coastGroundAt(
  biome: CoastBiome,
  x: number,
  z: number,
  seed: number,
  shoreZ: number,
): GroundType {
  if (biome === 'salt_flats') {
    const ground = westGround(x, z, seed, shoreZ - z, inletDistance(x, z, seed));
    if (ground !== 'salt' && ground !== 'mud') return ground;
    // Brine dries on the flats: on the hills over them the wind has left bare sand and thin grass.
    const over = borderHillAdd(x, z, seed) - DRY_HILL_M;
    if (over <= 0) return ground;
    return over < 0.8 + 1.4 * valueNoise(southSeed(seed, 22), x, z, 7) ? 'sand' : 'grass';
  }
  if (biome === 'crow_cliffs') return eastGround(x, z, seed, shoreZ - z);
  const n = southSeed(seed, 22);
  if (borderHillAdd(x, z, seed) > WOODED_HILL_M + 2.4 * fbm(n, x, z, 17)) return 'forest';
  return isCopse(x, z, 0.3 * (valueNoise(n, x, z, 9) - 0.5)) ? 'forest' : 'grass';
}

/** Forest floor under the groves of the shared scatter; it thins out towards the clearings. */
function isCopse(x: number, z: number, ragged: number): boolean {
  const core = groveCore(groveDensity(SCATTER_SEED, x, z)) + ragged;
  if (core < 0.4) return false;
  let clearing = Infinity;
  for (const area of SCATTER_CLEARINGS) clearing = Math.min(clearing, distanceToRect(area, x, z));
  return core > 0.4 + 0.8 * (1 - clearing / 14) && !scatterCleared(x, z);
}
