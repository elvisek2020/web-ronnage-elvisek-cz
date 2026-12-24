/**
 * M6.4 (docs/milestones/M6.4.md §3): Hraniční vrchy, the hills between the old land and the coast. The straight rim along
 * z 1024 is gone. Single hills take its place, each with a gentle back anybody climbs and a broken face: only the faces are
 * steep and close as rock (the slope rule of ./slope-rule), everything else is open land. Both halves of the generator read this one
 * function (north of z 1024 ./heights, south of it ./south-heights), so there is no seam.
 *
 * Owner: L1. Pure functions of the seed with their own random streams (`hashInts(seed, 970 + k)`).
 */
import { nearestOnPolyline, smoothstep } from './canvas';
import { hillHeight, type Hill } from './hill-shape';
import { PASS_ROADS } from './pass-roads';
import { CAULDRON } from './world-layout';
import { fbm, hashInts, valueNoise } from './random';

const s = (seed: number, k: number): number => hashInts(seed, 970 + k);

/** The hills lie inside this band (m): nothing outside it feels them. */
export const HILLS_Z: readonly [number, number] = [886, 1164];
/** The land north of this line stays open or closed as in the release before, but for the pass roads (tests). */
export const JOIN_Z0 = 924;

/**
 * West to east. Every hill has a back one walks up and most have one broken face, each looking another way; they stand
 * staggered and at a slant, so from above there is no line. The faces keep off every group of creatures (M4.18 included),
 * Zapomenutá mohyla and the fields of Kotvín; the backs may run out under them.
 */
export const BORDER_HILLS: readonly Hill[] = [
  {
    // A spur of the western edge: rock towards the flats, wood on its back.
    name: 'Rybářský vrch',
    crest: [
      { x: 4, z: 1004 },
      { x: 30, z: 1030 },
      { x: 62, z: 1058 },
    ],
    height: 15,
    back: 78,
    face: { toward: -28, width: 15 },
  },
  { name: 'Olšina nad průlazem', crest: [{ x: 92, z: 1000 }], height: 5, back: 44 },
  {
    // East of Olšový průlaz, over the flats.
    name: 'Olšový vrch',
    crest: [
      { x: 176, z: 1002 },
      { x: 204, z: 1030 },
      { x: 242, z: 1042 },
    ],
    height: 14,
    back: 80,
    face: { toward: -18, width: 14 },
  },
  {
    name: 'Zmijí kopec',
    crest: [{ x: 300, z: 1000 }],
    height: 7,
    back: 38,
    face: { toward: 120, width: 11 },
  },
  { name: 'Dunový kopec', crest: [{ x: 266, z: 1096 }], height: 4.5, back: 42 },
  { name: 'Racčí duna', crest: [{ x: 206, z: 1094 }], height: 3.5, back: 38 },
  { name: 'Slaná duna', crest: [{ x: 96, z: 1090 }], height: 3, back: 38 },
  {
    // Looks north-west over the alder wood; its back is the northern edge of the meadows.
    name: 'Liščí hřbet',
    crest: [
      { x: 304, z: 1058 },
      { x: 328, z: 1030 },
      { x: 360, z: 1010 },
    ],
    height: 9,
    back: 110,
    face: { toward: 218, width: 14 },
  },
  {
    // A lower step in front of it, over the barrows.
    name: 'Liščí stupeň',
    crest: [
      { x: 398, z: 1016 },
      { x: 432, z: 1004 },
    ],
    height: 8,
    back: 54,
    face: { toward: 14, width: 11 },
  },
  {
    // Western wall of Kupecká soutěska.
    name: 'Kupecký vrch',
    crest: [
      { x: 468, z: 1036 },
      { x: 472, z: 1016 },
      { x: 469, z: 1000 },
    ],
    height: 12,
    back: 104,
    face: { toward: 86, width: 13 },
  },
  {
    // Eastern wall.
    name: 'Mohylový vrch',
    crest: [
      { x: 524, z: 998 },
      { x: 532, z: 1022 },
      { x: 545, z: 1038 },
    ],
    height: 16,
    back: 84,
    face: { toward: -48, width: 14 },
  },
  {
    // Stříbrný pád comes down its southern face.
    name: 'Stříbrný vrch',
    crest: [
      { x: 622, z: 1042 },
      { x: 642, z: 1034 },
      { x: 670, z: 1044 },
    ],
    height: 19,
    back: 104,
    face: { toward: 0, width: 19 },
  },
  {
    name: 'Struskový kopec',
    crest: [{ x: 712, z: 1022 }],
    height: 8,
    back: 48,
    face: { toward: 200, width: 12 },
  },
  {
    // Looks north over the ash; one climbs it from the meadows.
    name: 'Popelný vrch',
    crest: [
      { x: 746, z: 1042 },
      { x: 764, z: 1026 },
      { x: 788, z: 1012 },
    ],
    height: 8,
    back: 104,
    face: { toward: 216, width: 14 },
  },
  {
    // East of Popelný průsmyk: its face stands over the road.
    name: 'Havraní vrch',
    crest: [
      { x: 878, z: 1042 },
      { x: 892, z: 1062 },
      { x: 920, z: 1080 },
    ],
    height: 18,
    back: 96,
    face: { toward: -52, width: 16 },
  },
  { name: 'Větrný kopec', crest: [{ x: 962, z: 1012 }], height: 6, back: 46 },
  {
    // A spur of the eastern edge.
    name: 'Větrná stěna',
    crest: [
      { x: 1022, z: 1040 },
      { x: 992, z: 1060 },
      { x: 972, z: 1082 },
    ],
    height: 11,
    back: 58,
    face: { toward: 128, width: 12 },
  },
];

/** Level floor beside the centre line of a pass and the way over which the hills rise to their height (m). */
const PASS_FLOOR_M = 9;
/** Kupecká soutěska is a gorge, the two others lie in open valleys. */
const PASS_RISE_M: Readonly<Record<string, number>> = { harbor_road: 24 };
const VALLEY_RISE_M = 46;

/** 0 on the pass roads, 1 away from them. */
export function passFactor(x: number, z: number): number {
  let factor = 1;
  for (const { id, points } of PASS_ROADS) {
    const { distance } = nearestOnPolyline(points, x, z);
    const rise = PASS_RISE_M[id] ?? VALLEY_RISE_M;
    factor = Math.min(factor, smoothstep((distance - PASS_FLOOR_M) / rise));
  }
  return factor;
}

/** The young river runs level below its fall: no hill lifts its banks. */
const riverFactor = (x: number, z: number): number =>
  z < 1058
    ? 1
    : Math.max(smoothstep((Math.abs(x - 642) - 16) / 26), 1 - smoothstep((z - 1058) / 10));

/** Popelný kotel keeps its form and its level. */
const craterFactor = (x: number, z: number): number =>
  smoothstep((Math.hypot(x - CAULDRON.x, z - CAULDRON.z) - 78) / 74);

/** Height (m) the hills add to the land at (x, z), 0 outside them. */
export function borderHillAdd(x: number, z: number, seed: number): number {
  if (z <= HILLS_Z[0] || z >= HILLS_Z[1]) return 0;
  // Rolling ground ties them together and takes the last trace of a line away.
  const edge = smoothstep((z - HILLS_Z[0]) / 70) * smoothstep((HILLS_Z[1] - z) / 62);
  const rolling = 5 * edge * Math.max(0, fbm(s(seed, 12), x, z, 74) - 0.34);
  const hills = hillHeight(BORDER_HILLS, x, z, (k) => s(seed, k === 5 ? 11 : k));
  const add = hills * Math.min(1, edge * 1.3) + rolling;
  return add <= 0 ? 0 : add * passFactor(x, z) * riverFactor(x, z) * craterFactor(x, z);
}

// --- where the regions of the coast meet (with the old land: ./join-land) ---------------------------------------------------------------------------

const wave = (seed: number, at: number, scale: number) => 2 * valueNoise(seed, at, 0, scale) - 1;

/** x between Slaniska and Kotvínské luhy, and between the meadows and Vraní útesy. */
export const westBorder = (z: number, seed: number): number =>
  322 + 17 * wave(s(seed, 7), z, 68) + 6 * wave(s(seed, 8), z, 19);
export const eastBorder = (z: number, seed: number): number =>
  756 + 15 * wave(s(seed, 9), z, 61) + 6 * wave(s(seed, 10), z, 17);
