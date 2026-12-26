/**
 * The volcano around Popelný kotel (docs/maps.md „Sopka“): the round wall of M6.2 becomes a breached cone. High and
 * ragged at the back, low beside Kotelní průrva where the side fell out, ribs down the outer face, and outside a long
 * apron of old ash. One looks into it from the camp U Hlásky and from the top of Černá Hláska.
 *
 * Heights only, the very last step of ./heights. Which cell is open, and what it is made of, is still decided on the
 * land before this step (`HeightResult.walked`), so not one cell opens or closes and nobody has to move; the shape
 * keeps every quad with an open cell gentle in return (./volcano.test.ts).
 */
import { clamp01, lerp, nearestOnPolyline, smoothstep } from './canvas';
import { MAX_WALKABLE_SLOPE } from '@ronnage/content-schema';
import { HEIGHT_SPACING_M, HeightGrid } from './height-grid';
import { fbm, hashInts, valueNoise } from './random';
import { CAULDRON, ROADS, TRAILS } from './world-layout';

export const VOLCANO = {
  /** Beyond this (m from the middle) the land is as it was. */
  reach: 112,
  /** Crest over the floor: beside the gap, and at its one summit (m). */
  crestLow: 32,
  crestHigh: 74,
  /** The summit: angle from the back (degrees), and how far round the crest falls away from it. */
  summit: -16,
  falls: 142,
  /** Angle from the gap (degrees) from which on the wall may rise over the old one. */
  flank: 34,
  /** Where the crest runs (m from the middle), and how far it wanders. */
  crestAt: 52.4,
  crestWander: 2,
  /** Teeth of the crest (m, ±). */
  ragged: 7,
  /** The inner wall up to here is the old one: the camera of somebody on the floor has the room it had. */
  innerKept: 48,
  /** The foot (m): from here on outwards open land begins. */
  foot: 67,
  /** Ribs of the outer face: how many, and how far they stand out (m). */
  ribs: 11,
  ribRise: 12,
  /** How hollow the outer face is, 0–1: steep under the crest, long at the foot, but never so flat there that it looked open. */
  hollow: 0.45,
  /** Rise of the apron at the foot of the wall (m), level up to `apronFrom`, gone at `reach`. */
  apron: 13,
  apronFrom: 72,
  /** Concave: hardly there at the hem, steepest under the wall. */
  apronBend: 1.2,
  /**
   * The lava heart: a niche in the back wall behind a lip of scree, where the last fire lies. Angle from the back, half its
   * width (radians · m), from where to where (m from the middle), its floor and the lip over the floor of the crater (m).
   */
  heart: { deg: 3, half: 7, from: 41, to: 48.5, floor: 2.4, lip: 3.4 },
  /** The eastern mountains begin here (x). */
  east: 984,
} as const;

/** Angle (0 = the gap, π = the back) of a point around the middle. */
function fromGap(dx: number, dz: number, r: number): number {
  return Math.acos(Math.min(1, Math.max(-1, (dx * CAULDRON.gap.x + dz * CAULDRON.gap.z) / r)));
}

/** Roads and the way in, beside which the apron ends. */
const WAYS = [...ROADS, ...TRAILS].filter(({ points }) =>
  points.some((p) => Math.hypot(p.x - CAULDRON.x, p.z - CAULDRON.z) < VOLCANO.reach + 40),
);
/** Half a road and its verge (m). */
const WAY_M = 9;

/** Rise of the ash around the foot (m): never steeper than `apron · bend / (reach − apronFrom)`, whatever ends it. */
function apronRise(x: number, z: number, r: number): number {
  const { reach, apronFrom, apron, apronBend, east } = VOLCANO;
  let room = Math.min(reach - r, east - x);
  for (const { points } of WAYS) {
    if (room <= 0) return 0;
    room = Math.min(room, nearestOnPolyline(points, x, z).distance - WAY_M);
  }
  return apron * clamp01(room / (reach - apronFrom)) ** apronBend;
}

/** Steepest edge of a quad of the field (rise per metre). */
function steepest(grid: HeightGrid, i: number, j: number): number {
  const [a, b, c, d] = [
    grid.get(i, j),
    grid.get(i + 1, j),
    grid.get(i, j + 1),
    grid.get(i + 1, j + 1),
  ];
  return (
    Math.max(Math.abs(b - a), Math.abs(c - a), Math.abs(d - b), Math.abs(d - c)) / HEIGHT_SPACING_M
  );
}

/** Width of the crest (m). */
const CREST_WIDE_M = 1.8;
/** So far over the floor nobody ever stood (m). */
const CREST_M = 20;

/** Somebody may stand in a quad of this sample, at the foot of the wall or on the floor; the crest is nobody's. */
function walkedBy(before: HeightGrid, i: number, j: number, floor: number): boolean {
  if (before.get(i, j) > floor + CREST_M) return false;
  return [i - 1, i].some((a) =>
    [j - 1, j].some((b) => steepest(before, a, b) <= MAX_WALKABLE_SLOPE),
  );
}

/** Angle from the back, −π to π. */
const fromBack = (dx: number, dz: number): number =>
  Math.atan2(
    dx * CAULDRON.gap.z - dz * CAULDRON.gap.x,
    -(dx * CAULDRON.gap.x + dz * CAULDRON.gap.z),
  );

/** Height of the crest over the floor in the direction (dx, dz) (m): one summit, falling both ways round to the gap. */
export function crestRise(seed: number, dx: number, dz: number, r: number): number {
  const { summit, falls, crestLow, crestHigh, ragged } = VOLCANO;
  let aside = Math.abs((fromBack(dx, dz) * 180) / Math.PI - summit);
  aside = Math.min(aside, 360 - aside);
  const down = clamp01(aside / falls);
  // Half a cosine, half a straight line: a peak and no table.
  const up = 1 - 0.5 * smoothstep(down) - 0.5 * down;
  // Noise on a ring: the same all the way up a face.
  const [ux, uz] = [dx / r, dz / r];
  const teeth =
    (fbm(hashInts(seed, 951), 300 + 60 * ux, 300 + 60 * uz, 25) - 0.5) * 2 +
    (valueNoise(hashInts(seed, 952), 300 + 60 * ux, 300 + 60 * uz, 11) - 0.5) * 0.5;
  return lerp(crestLow, crestHigh, up) + teeth * ragged * (0.5 + 0.5 * up);
}

/** A low crest runs where the old wall reaches its height, so the whole width behind it is slope and no table (m from the middle). */
function crestRadius(rise: number): number {
  const { floorRadius, rimCrest, rimRise } = CAULDRON;
  const share = clamp01(rise / rimRise);
  // Inverse of `smoothstep`.
  const t = 0.5 - Math.sin(Math.asin(1 - 2 * share) / 3);
  return Math.min(VOLCANO.crestAt, floorRadius + t * (rimCrest - floorRadius) + 1);
}

/** Open land around the foot never gets steeper than this (rise per metre, a shade over `WALK_SLOPE` of ./slope-rule). */
const APRON_SLOPE = 0.44;

/** `apronRise` of every sample, lowered where the land under it is steep already. */
function apronField(before: HeightGrid): Float64Array {
  const { x: cx, z: cz } = CAULDRON;
  const { reach, innerKept } = VOLCANO;
  const { n } = before;
  const apron = new Float64Array(n * n);
  const quads: [number, number][] = [];
  before.forBox(cx - reach, cz - reach, cx + reach, cz + reach, (i, j, x, z) => {
    const r = Math.hypot(x - cx, z - cz);
    if (r > innerKept && r < reach) apron[j * n + i] = apronRise(x, z, r);
    if (r > innerKept && steepest(before, i, j) <= MAX_WALKABLE_SLOPE) quads.push([i, j]);
  });
  for (let round = 0, changed = true; changed && round < 400; round++) {
    changed = false;
    for (const [i, j] of quads) {
      const k = j * n + i;
      const corners = [k, k + 1, k + n, k + n + 1];
      const [a, b, c, d] = corners.map(
        (at) => (before.h[at] as number) + (apron[at] as number),
      ) as [number, number, number, number];
      // The steepest corner of the bilinear quad.
      const over =
        Math.hypot(
          Math.max(Math.abs(b - a), Math.abs(d - c)),
          Math.max(Math.abs(c - a), Math.abs(d - b)),
        ) -
        APRON_SLOPE * HEIGHT_SPACING_M;
      if (over <= 1e-3) continue;
      // Its highest corner that stands on the apron gives way.
      const heights = [a, b, c, d];
      let high = -1;
      for (let m = 0; m < 4; m++) {
        if ((apron[corners[m] as number] as number) <= 0) continue;
        if (high < 0 || (heights[m] as number) > (heights[high] as number)) high = m;
      }
      if (high < 0) continue;
      const at = corners[high] as number;
      apron[at] = Math.max(0, (apron[at] as number) - Math.max(over, 0.01));
      changed = true;
    }
  }
  return apron;
}

/** The niche of the lava heart cut into the wall `h`. */
function intoHeart(
  h: number,
  floor: number,
  angle: number,
  dx: number,
  dz: number,
  r: number,
): number {
  const { deg, half, from, to, floor: bed, lip } = VOLCANO.heart;
  if (angle < 2 || r > to + 4) return h;
  const aside = Math.abs(r * (fromBack(dx, dz) - (deg * Math.PI) / 180));
  const into = smoothstep((half + 3.5 - aside) / 3.5) * smoothstep((to + 1.8 - r) / 2);
  return lerp(h, Math.min(h, floor + (r < from ? lip : bed)), into);
}

/** Raises the cone over the finished land. */
export function raiseVolcano(grid: HeightGrid, seed: number): void {
  const { x: cx, z: cz } = CAULDRON;
  const { reach, foot, innerKept } = VOLCANO;
  const floor = grid.at(cx, cz);
  const before = new HeightGrid();
  before.h.set(grid.h);
  const apron = apronField(before);
  const add: [number, number, number][] = [];
  grid.forBox(cx - reach, cz - reach, cx + reach, cz + reach, (i, j, x, z) => {
    const [dx, dz] = [x - cx, z - cz];
    const r = Math.hypot(dx, dz);
    if (r >= reach || r <= CAULDRON.floorRadius) return;
    const old = grid.get(i, j);
    const angle = fromGap(dx, dz, r);
    const base = old + (apron[j * grid.n + i] as number);
    let h = base;
    if (r < foot && !walkedBy(before, i, j, floor)) {
      const open = CAULDRON.gapHalfWidth + 3;
      const lateral = Math.abs(-dx * CAULDRON.gap.z + dz * CAULDRON.gap.x);
      const gap = angle < Math.PI / 2 ? smoothstep((lateral - open) / 10) : 1;
      const [ux, uz] = [dx / r, dz / r];
      const crest = floor + crestRise(seed, dx, dz, r);
      const at =
        crestRadius(crest - floor) +
        VOLCANO.crestWander *
          2 *
          (valueNoise(hashInts(seed, 953), 300 + 60 * ux, 300 + 60 * uz, 9) - 0.5);
      let shape: number;
      if (r <= at) {
        // The old wall, then on to the crest.
        const t = r <= innerKept ? 0 : clamp01((r - innerKept) / (at - innerKept));
        shape = lerp(Math.min(old, crest), crest, t);
      } else {
        // A crest as wide as a sample of the field: a knife edge would turn into a picket fence.
        const t = Math.max(0, r - at - CREST_WIDE_M) / (foot - at - CREST_WIDE_M);
        // Down to the ground at the foot of this ray, not to the old wall between.
        const [fx, fz] = [cx + ux * (foot + 1), cz + uz * (foot + 1)];
        const ground = Math.min(crest, before.at(fx, fz) + apronRise(fx, fz, foot + 1));
        shape = lerp(ground, crest, lerp(1 - t, (1 - t) ** 2, VOLCANO.hollow));
        // Sharp ribs with round gullies between them, at uneven steps.
        const wave = Math.abs(
          Math.cos(
            (VOLCANO.ribs / 2) * Math.atan2(dz, dx) + 4 * fbm(hashInts(seed, 954), x, z, 46),
          ),
        );
        shape += VOLCANO.ribRise * (0.62 - wave) * Math.sin(Math.PI * Math.min(1, t * 1.1)) ** 1.1;
      }
      // Beside the gap the side fell out: there the wall only gets lower.
      const free = smoothstep(((angle * 180) / Math.PI - VOLCANO.flank) / 30);
      h = lerp(old, Math.min(shape, base + 90 * free * free), gap);
      h = intoHeart(h, floor, angle, dx, dz, r);
    }
    add.push([i, j, h]);
  });
  for (const [i, j, h] of add) grid.set(i, j, h);
}
