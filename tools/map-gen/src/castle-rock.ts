/**
 * H1 (docs/milestones/H1.md, ADR 0102): the rock under the castle Strážov, the very last step of ./heights: the snowy crag over Pobořená
 * brána becomes a level rock with a moat before it. Which cell is open on it says ./castle.
 */
import { CASTLE, CASTLE_LAND } from '@ronnage/shared';
import { clamp01, lerp, smoothstep } from './canvas';
import type { HeightGrid } from './height-grid';
import { valueNoise } from './random';

/** Samples of the level rock under walls and court (m). Its cliffs fall over one sample, in the north and west down to the old meadows. */
const ROCK = { x0: 912, z0: 496, x1: 992, z1: 560 } as const;
/** A spur of it in the north carries the terrace. */
const SPUR = { x0: 960, x1: 972, z: 492 } as const;
/** East of the rock the foot of the mountains comes up again, steep on both sides: the next sample is at most this high. */
const EAST = { x: 996, height: 42 } as const;

/** Bed of the moat (m over the sea) before the southern wall and round the south-western bastion. */
const BED = CASTLE.court + CASTLE.moat;
const WATER = CASTLE.court + CASTLE.water;
const MOAT = { x0: 908, x1: 988, z0: 564, z1: 572 } as const;
const ARM = { x: 908, z0: 544 } as const;
/** Towards the meadow in the west and the lower end of the ward it is shallow, so that its banks are banks and no walls. */
const SHALLOW = { x: 904, ward: 572, wardTo: 924, bed: WATER - 0.8 } as const;
/** Where the rock closes it in the east (m over the sea). */
const MOAT_END = { x: 992, height: WATER + 4 } as const;

/**
 * Between the castle and the mountain a strip of meadow climbed into a dead end: now the mountain comes down to the castle there, and ends as a
 * face of rock across the ward where the ruined wall begins.
 */
const FOOT = { x0: 996, x1: 1012, z0: 540, face: [563, 579], rise: 0.95 } as const;
const footAt = (x: number, z: number): number =>
  40 +
  FOOT.rise * (x - FOOT.x0) +
  7 * (valueNoise(7101, x, z, 13) - 0.5) +
  4 * (valueNoise(7102, x, z, 5) - 0.5);

function moatBed(x: number, z: number): number | null {
  if (x >= MOAT.x0 && x <= MOAT.x1 && z >= MOAT.z0 && z <= MOAT.z1)
    return z === SHALLOW.ward && x <= SHALLOW.wardTo ? SHALLOW.bed : BED;
  if (x === ARM.x && z >= ARM.z0 && z < MOAT.z0) return BED;
  if (x === SHALLOW.x && z >= ARM.z0 && z <= MOAT.z1) return SHALLOW.bed;
  return null;
}

/** The rock, the moat and the foot of the eastern mountains in the height field. */
export function raiseCastle(grid: HeightGrid): void {
  const { x0, z0, x1, z1 } = CASTLE_LAND;
  grid.forBox(x0, z0, x1, z1, (i, j, x, z) => {
    const was = grid.get(i, j);
    if (z >= ROCK.z0 && z <= ROCK.z1) {
      if (x >= ROCK.x0 && x <= ROCK.x1) return grid.set(i, j, CASTLE.court);
      if (x === EAST.x) grid.set(i, j, Math.min(was, EAST.height));
    }
    if (z === SPUR.z && x >= SPUR.x0 && x <= SPUR.x1) return grid.set(i, j, CASTLE.court);
    const bed = moatBed(x, z);
    if (bed !== null) return grid.set(i, j, bed);
    if (x === MOAT_END.x && z >= MOAT.z0 && z <= MOAT.z1)
      return grid.set(i, j, Math.min(was, MOAT_END.height));
    if (x < FOOT.x0 || x > FOOT.x1 || z < FOOT.z0) return;
    const [from, to] = FOOT.face;
    const share = 1 - smoothstep(clamp01((z - from) / (to - from)));
    if (share > 0) grid.set(i, j, Math.max(grid.get(i, j), lerp(was, footAt(x, z), share)));
  });
}
