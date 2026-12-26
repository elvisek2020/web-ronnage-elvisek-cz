/**
 * The volcano around Popelný kotel as a picture: where old lava ran down its outer face and where the fire still shows through
 * the closed rock. One pure function for the terrain shader and the atlas of the client, like `craterCrack` for the floor; the
 * shape itself is in the height field (tools/map-gen/src/volcano.ts).
 *
 * What glows burns (docs/modules/hazards.md), so nothing here may glow where somebody can stand: every vein ends in closed rock
 * (tools/map-gen/src/volcano.test.ts asks the real map).
 */
import { CRATER } from './crater';
import { latticeNoise } from './scatter';

const SEED = 95_110;
const DEG = Math.PI / 180;

/** Old lava on the outer face: angle from the back (degrees, against the clock), half width, how far it ran, where its vein ends (0 = cold). */
export interface LavaStream {
  readonly deg: number;
  readonly half: number;
  readonly reach: number;
  readonly vein: number;
}

export const VOLCANO_LOOK = {
  /** Nothing of it farther from the middle than this (m). */
  reach: 104,
  /** The face: crest and foot (m from the middle). */
  crest: 53,
  foot: 67,
  /** Dark ash thins out from the foot to here (m). */
  dust: 101,
  streams: [
    { deg: 11, half: 3, reach: 94, vein: 63 },
    { deg: 45, half: 2.4, reach: 84, vein: 0 },
    { deg: 74, half: 3.6, reach: 99, vein: 62.5 },
    { deg: 106, half: 2.6, reach: 86, vein: 60 },
    { deg: 133, half: 2.2, reach: 80, vein: 59 },
    { deg: -27, half: 3.3, reach: 90, vein: 62 },
    { deg: -58, half: 2.6, reach: 98, vein: 0 },
    { deg: -84, half: 3.4, reach: 91, vein: 63 },
    { deg: -112, half: 2.4, reach: 84, vein: 61 },
    { deg: -136, half: 2.2, reach: 79, vein: 58 },
  ],
  /**
   * The lava heart: a crusted pool in the niche of the back wall behind its lip of scree (`VOLCANO.heart` of tools/map-gen):
   * angle, half its width, from where to where (m from the middle). `fall` = the tongue of old lava that once ran into it down
   * the wall: where it leaves the rock (m over the floor), half its width up there and at the pool. The wall is nearly upright,
   * so its shape is a matter of height and only the terrain shader knows it.
   */
  heart: { deg: 3, half: 6, from: 41.6, to: 47.8, fall: { top: 33, halfTop: 0.8, halfFoot: 4.4 } },
} as const satisfies {
  reach: number;
  crest: number;
  foot: number;
  dust: number;
  streams: readonly LavaStream[];
  heart: {
    deg: number;
    half: number;
    from: number;
    to: number;
    fall: { top: number; halfTop: number; halfFoot: number };
  };
};

export interface VolcanoLook {
  /** Dark basalt instead of the rock and ash of the waste, 0–1. */
  basalt: number;
  /** An old lava stream, 0–1. */
  stream: number;
  /** Distance from the nearest glowing vein (m), `FAR` = none near. */
  vein: number;
}

const FAR = 99;
const step01 = (a: number, b: number, v: number): number => {
  const t = Math.min(Math.max((v - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};
const wave = (at: number, row: number, scale: number, salt: number): number =>
  2 * latticeNoise(SEED, at, row * 40, scale, salt) - 1;

/** The volcano at (x, z), metres of the zone; writes into `out`. */
export function volcanoLook(x: number, z: number, out: VolcanoLook): VolcanoLook {
  const { reach, crest, foot, dust, streams, heart } = VOLCANO_LOOK;
  out.basalt = 0;
  out.stream = 0;
  out.vein = FAR;
  const dx = x - CRATER.x;
  const dz = z - CRATER.z;
  const r = Math.hypot(dx, dz);
  if (r >= reach || r < CRATER.floorRadius - 3) return out;
  const back = -(dx * CRATER.gap.x + dz * CRATER.gap.z);
  const side = dx * CRATER.gap.z - dz * CRATER.gap.x;
  // The gap and its trail keep the ash one walks on.
  const way = back < 0 ? step01(9, 19, Math.abs(side)) : 1;
  if (way === 0) return out;
  const fray =
    9 * (latticeNoise(SEED, x, z, 11, 1) - 0.5) + 4 * (latticeNoise(SEED, x, z, 3.5, 2) - 0.5);
  out.basalt =
    way *
    step01(CRATER.floorRadius - 2, CRATER.floorRadius + 4, r + fray * 0.4) *
    (1 - step01(foot, dust, r + fray));
  const angle = Math.atan2(side, back);
  let row = 0;
  for (const s of streams) {
    row++;
    let turn = angle - s.deg * DEG;
    if (turn > Math.PI) turn -= 2 * Math.PI;
    if (turn < -Math.PI) turn += 2 * Math.PI;
    if (Math.abs(turn) > 0.5) continue;
    // It finds its way: hardly aside on the steep face, in bends on the ash below.
    const bend = (0.8 + 0.26 * Math.max(0, r - foot)) * wave(r, row, 13, 3);
    const lateral = Math.abs(r * turn - bend);
    if (r > crest - 1) {
      const wide = s.half * (1 + 0.035 * Math.max(0, r - foot)) + 0.9 * wave(r, row, 4, 4);
      const end = 1 - step01(s.reach - 5, s.reach, r + 0.5 * lateral);
      out.stream = Math.max(
        out.stream,
        way * end * (1 - step01(wide * 0.72, wide * 1.12, lateral)),
      );
    }
    if (s.vein > 0 && r > crest - 1.5) {
      const own = Math.abs(r * turn - bend - 0.7 * wave(r, row, 3, 5));
      out.vein = Math.min(out.vein, Math.hypot(own, Math.max(0, r - s.vein, crest + 0.5 - r)));
    }
  }
  // The heart: a pool with a ragged shore.
  const aside = r * (angle - heart.deg * DEG);
  const middle = (heart.from + heart.to) / 2;
  const deep = (heart.to - heart.from) / 2;
  const round =
    Math.hypot(aside / heart.half, (r - middle) / deep) + 0.16 * wave(aside + 50, 21, 2.6, 6);
  out.vein = Math.min(out.vein, Math.max(0, (round - 1) * deep));
  return out;
}
