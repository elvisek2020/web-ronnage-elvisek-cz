/**
 * M4.17: the net of glowing cracks on the floor of Popelný kotel, one shape for the map (`ember` cells, tools/map-gen)
 * and for the client, which draws the same lines finer than the 1 m ground cells can. The crust lies in plates
 * (`PLATE_M`); between them runs one connected net, whole in the middle, broken towards the wall, with one arm
 * out through Kotelní průrva so the way in shows from the waste. Pure and deterministic (integer hashes).
 */
import { hash32, latticeNoise } from './scatter';

/** The crater as the net sees it (equal to `CAULDRON` of tools/map-gen, a test compares them). */
export const CRATER = {
  x: 900,
  z: 900,
  floorRadius: 38,
  gap: { x: -0.4472136, z: -0.8944272 },
  gapHalfWidth: 8,
  /** The net ends this far from the middle (m), in the gap only beyond the floor. */
  reach: 78,
} as const;

const SEED = 41_725;
const PLATE_M = 9.5;
const WANDER_M = 4.5;

/** A crack is painted as `ember` within this distance of its line (m). */
export const CRATER_CRACK_M = 0.55;

/**
 * M4.18: cracks hurt, so there is none where a quest makes one stand still: around the three points of `cauldron_heart`
 * (content/quests/objects.yaml, a map-gen test compares them).
 */
export const CRATER_CLEAR = {
  radius: 3,
  points: [
    { x: 870, z: 900 },
    { x: 898, z: 920 },
    { x: 902.5, z: 871 },
  ],
} as const;
/** The crust closes over within this belt around the clear circles (m). */
const CLEAR_EDGE_M = 1;

export interface CraterCrack {
  /** Distance from the line of the nearest crack (m). */
  readonly distance: number;
  /** How much of it is there, 0–1 (0 = the crust has closed over it). */
  readonly alive: number;
}

const NONE: CraterCrack = { distance: PLATE_M, alive: 0 };

const at = (value: number) => value / 4_294_967_296;
const plateX = (i: number, j: number) => (i + 0.15 + 0.7 * at(hash32(SEED, i, j, 1))) * PLATE_M;
const plateZ = (i: number, j: number) => (j + 0.15 + 0.7 * at(hash32(SEED, i, j, 2))) * PLATE_M;

/** The crack nearest to (x, z) in metres of the zone. */
export function craterCrack(x: number, z: number): CraterCrack {
  const dx = x - CRATER.x;
  const dz = z - CRATER.z;
  const r = Math.sqrt(dx * dx + dz * dz);
  if (r > CRATER.reach) return NONE;
  if (r > CRATER.floorRadius - 1) {
    const forward = dx * CRATER.gap.x + dz * CRATER.gap.z;
    const lateral = Math.abs(dz * CRATER.gap.x - dx * CRATER.gap.z);
    if (forward <= 0 || lateral > CRATER.gapHalfWidth - 1.5) return NONE;
  }
  // The lines wander: a broken crust, no tiles.
  const wx =
    x + WANDER_M * (latticeNoise(SEED, x, z, 6, 5) + 0.4 * latticeNoise(SEED, x, z, 2.2, 7) - 0.7);
  const wz =
    z + WANDER_M * (latticeNoise(SEED, x, z, 6, 6) + 0.4 * latticeNoise(SEED, x, z, 2.2, 8) - 0.7);
  const i0 = Math.floor(wx / PLATE_M);
  const j0 = Math.floor(wz / PLATE_M);
  let own = Infinity;
  let ox = 0;
  let oz = 0;
  const plates: number[] = [];
  for (let j = j0 - 2; j <= j0 + 2; j++) {
    for (let i = i0 - 2; i <= i0 + 2; i++) {
      const px = plateX(i, j);
      const pz = plateZ(i, j);
      plates.push(px, pz);
      const d = (px - wx) * (px - wx) + (pz - wz) * (pz - wz);
      if (d < own) [own, ox, oz] = [d, px, pz];
    }
  }
  let distance: number = PLATE_M;
  for (let k = 0; k < plates.length; k += 2) {
    const ex = (plates[k] as number) - ox;
    const ez = (plates[k + 1] as number) - oz;
    const length = Math.sqrt(ex * ex + ez * ez);
    if (length === 0) continue;
    const d = ((ox + ex / 2 - wx) * ex + (oz + ez / 2 - wz) * ez) / length;
    if (d < distance) distance = d;
  }
  // Whole in the middle, broken towards the wall and out in the waste.
  const gone = r > CRATER.floorRadius - 1 ? 0.25 + (r - CRATER.floorRadius) / 90 : r / 95;
  const t = (latticeNoise(SEED, x, z, 5, 3) - gone) / 0.12 + 0.5;
  let alive = t < 0 ? 0 : t > 1 ? 1 : t;
  for (const p of CRATER_CLEAR.points) {
    const d = Math.sqrt((x - p.x) * (x - p.x) + (z - p.z) * (z - p.z));
    const open = (d - CRATER_CLEAR.radius) / CLEAR_EDGE_M;
    if (open < 1) alive *= open < 0 ? 0 : open;
  }
  return { distance, alive };
}
