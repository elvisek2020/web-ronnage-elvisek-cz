/**
 * Waterfalls of the mountains (docs/modules/client-render-world.md „Vodopády z hor“): Bílá stužka with its two steps and the falls behind
 * the zone. The map says where such a fall lands and how high it is, the client finds the cliff behind it: the height field has one sample
 * every four metres, so a wall of forty metres leans back by ten, and a fall drawn at the place of its prop hung in the air before it.
 *
 * So the water starts where it can leave the rock and land clear of it (`planCliffFall`), comes there in a stream, from a spring or from the
 * foot of the fall above, and runs on from its foot to the next water. A skin of broken rock (`buildFallCliff`) lies over the land under all
 * of it: the bed with its banks, the notch in the edge, the wall behind the water and the buttresses beside it. The water itself is that of
 * the coast (`coast-fall.ts`).
 *
 * Only a picture: the rock covers land the map closed and never a cell somebody may stand in (tested). Geometry is pure and deterministic.
 */
import type { MapProp } from '@ronnage/content-schema';
import { propSize, type HeightAt } from '../props';
import { broken } from './broken-rock';
import {
  GRAVITY,
  STREAM_MPS,
  buildCoastFall,
  streamHalf,
  type CoastFallArrays,
  type CoastFallPlan,
} from './coast-fall';
import { blockFaces } from './fall-rocks';
import { valueNoise } from './ground-palette';
import { SOUTH_TREES_Z } from './south-look';

type Vec = readonly [number, number, number];
export type IsOpen = (x: number, z: number) => boolean;

/** The falls of the mountains: all but those of the coast. */
export const mountainFalls = (props: readonly MapProp[]): MapProp[] =>
  props.filter((prop) => prop.model === 'waterfall' && prop.z < SOUTH_TREES_Z);

/** So far behind its prop the edge of a fall may lie, and so far in front of it the foot (m). */
const BEHIND_M = 32;
const BEFORE_M = 14;
/** The falling water keeps this far from the land behind it, but for the last metres of the drop (m). */
const CLEAR_M = 0.6;
const APRON_M = 1.3;
/** A stream begins at most this far behind the edge where no fall feeds it (m), in steps of this length. */
const SPRING_M = 15;
const STEP_M = 0.75;
/** A fall this near behind another one feeds it (m). */
const FEEDS_M = 90;
/** The water is so much wider than its prop says: it lies farther back than it, and the strands leave gaps. */
const WIDER = 1.25;
/** The bed over the land, the water over the bed (m). */
const BED_M = 0.35;
const DEPTH_M = 0.4;
/** Steeper the bed never runs (fall per metre). */
const RAPID_SLOPE = 1.3;
/** The brook at the foot is so shallow that one walks through it (m), and half as wide as this share of the fall. */
const BROOK_DEPTH_M = 0.1;
const BROOK_HALF = 0.24;
/** Columns of its sheet. */
const BROOK_COLUMNS = 12;
/** Water this near before the foot is the pool the fall lands in (m). */
const POOL_M = 1.5;
/** So far the foot looks for water to run to (m). */
const BROOK_M = 30;

const clamp = (t: number) => Math.min(Math.max(t, 0), 1);
const smooth = (a: number, b: number, t: number) => {
  const s = clamp((t - a) / (b - a));
  return s * s * (3 - 2 * s);
};
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

export interface CliffFall {
  readonly prop: MapProp;
  /** The stream to the edge and the drop, for `buildCoastFall`. */
  readonly plan: CoastFallPlan;
  /** From the foot to the next water; none where the stream of the fall below begins there. */
  readonly brook: readonly (readonly [x: number, z: number])[];
  /** Metres in front of the prop: where the water leaves the rock, where it lands, where its stream begins. */
  readonly edge: number;
  readonly landing: number;
  readonly start: number;
  /** The fall that feeds it, null = it springs up itself; and how wide that one is. */
  readonly above: MapProp | null;
  readonly fed: number | null;
  /** Middle and height of the bed so many metres in front of the prop (from `start` to `edge`). */
  readonly bedAt: (out: number) => { readonly across: number; readonly y: number };
}

/** World point `out` metres in front of the prop (the way the water falls) and `across` metres aside. */
const pointOf = (prop: MapProp) => {
  const [dirX, dirZ] = [Math.sin(prop.rot), Math.cos(prop.rot)];
  return (out: number, across: number): [number, number] => [
    prop.x + dirX * out + dirZ * across,
    prop.z + dirZ * out - dirX * across,
  ];
};

/** The land, and where water lies on it the surface of that. Pure. */
export const landOrWater =
  (landAt: HeightAt, waterLevelAt: HeightAt): HeightAt =>
  (x, z) => {
    const level = waterLevelAt(x, z);
    return Number.isFinite(level) ? Math.max(level, landAt(x, z)) : landAt(x, z);
  };

/** Metres the water has flown out after falling `drop` metres. */
const flown = (drop: number) => STREAM_MPS * Math.sqrt((2 * Math.max(drop, 0)) / GRAVITY);

/**
 * Where the water leaves the rock and where it lands: the edge as far back as it may lie so that the water falls clear of the land behind it
 * and does not land halfway up. Pure.
 */
function leap(
  landAt: (out: number) => number,
  top: number,
  base: number,
): { readonly edge: number; readonly landing: number; readonly y: number } {
  for (let edge = -BEHIND_M; edge < BEFORE_M; edge += 0.25) {
    if (landAt(edge) > top - BED_M - DEPTH_M) continue;
    let landing = edge;
    let clear = true;
    const y = () => top - (GRAVITY / 2) * ((landing - edge) / STREAM_MPS) ** 2;
    while (landing < BEFORE_M && y() > landAt(landing) + BROOK_DEPTH_M && y() > base - 1) {
      const low = y() < landAt(landing + 3) + 2.6;
      if (!low && landAt(landing - CLEAR_M) > y() - 0.3) clear = false;
      landing += 0.1;
    }
    const ground = landAt(landing);
    // Not on a ledge of the wall: the land in front of it is nearly level.
    if (clear && landing < BEFORE_M && ground - landAt(landing + 3) < APRON_M)
      return { edge, landing, y: ground + BROOK_DEPTH_M };
  }
  const landing = Math.min(flown(top - base), BEFORE_M);
  return { edge: landing - flown(top - base), landing, y: base + BROOK_DEPTH_M };
}

/** The brook from the foot to the nearest water in front of it, in a slight bend, a little way into it. Pure. */
function brookOf(
  prop: MapProp,
  landing: number,
  waterLevelAt: HeightAt,
): (readonly [number, number])[] {
  const point = pointOf(prop);
  let to: { out: number; across: number } | null = null;
  let best = Infinity;
  for (let out = landing + 1; out < landing + BROOK_M; out += 0.5)
    for (let across = -12; across <= 12; across += 0.5) {
      // Straight on rather than aside.
      const far = Math.hypot(out - landing, across * 1.8);
      if (far < best && Number.isFinite(waterLevelAt(...point(out, across))))
        [best, to] = [far, { out, across }];
    }
  if (!to) return [];
  const length = to.out + 2.5 - landing;
  const count = Math.max(3, Math.round(length / STEP_M));
  return Array.from({ length: count + 1 }, (_, k) => {
    const t = k / count;
    const bend = Math.sin(t * Math.PI * 2) * Math.sin(t * Math.PI) * Math.min(length * 0.07, 1.1);
    return point(landing + length * t, to.across * smooth(0, 1, t) + bend);
  });
}

function planCliffFall(
  prop: MapProp,
  landAt: HeightAt,
  baseY: number,
  waterLevelAt: HeightAt,
  above: CliffFall | null,
  feeds: boolean,
): CliffFall {
  const height = propSize(prop).height;
  const width = propSize(prop).width * WIDER;
  const point = pointOf(prop);
  const [dirX, dirZ] = [Math.sin(prop.rot), Math.cos(prop.rot)];
  /** The highest land across the water. */
  const wide = (out: number, middle: number, half: number) =>
    Math.max(...[-1, -0.5, 0, 0.5, 1].map((u) => landAt(...point(out, middle + u * half))));
  const top = baseY + height;
  // The land along the middle, once every 10 cm: the search below asks for it all the time.
  const profile = Array.from({ length: (BEHIND_M + BEFORE_M + 5) * 10 }, (_, k) =>
    wide(k / 10 - BEHIND_M - 1, 0, width * 0.32),
  );
  const { edge, landing, y } = leap(
    (out) => profile[Math.round((out + BEHIND_M + 1) * 10)] ?? profile.at(-1)!,
    top,
    baseY,
  );
  // A pool right at the foot takes the water in at its surface, and no brook has to lead there.
  const pool = waterLevelAt(...point(landing + POOL_M, 0));
  const inPool = Number.isFinite(pool);
  const footY = inPool ? Math.max(y, pool + 0.02) : y;
  // Where it comes from, in metres of this fall.
  const from = above ? above.plan.foot : null;
  const start = from
    ? (from[0] - prop.x) * dirX + (from[2] - prop.z) * dirZ - 0.5
    : edge - SPRING_M;
  const aside = from ? (from[0] - prop.x) * dirZ - (from[2] - prop.z) * dirX : 0;
  const count = Math.max(4, Math.ceil((edge - start) / STEP_M));
  const length = edge - start;
  const begins = above ? 0.8 : 0.42;
  const bed: { across: number; y: number }[] = [];
  let bottom = top - DEPTH_M;
  // From the edge upwards: never lower than below, never in the land.
  for (let k = 0; k <= count; k++) {
    const t = k / count;
    const bend = Math.sin(t * Math.PI * 2) * Math.sin(t * Math.PI) * Math.min(length * 0.06, 2);
    const across = aside * smooth(0.1, 0.9, t) + bend;
    const half = streamHalf({ width, begins, even: true }, 1 - t, t * length) + 0.3;
    bottom = Math.max(bottom, wide(edge - t * length, across, half) + BED_M);
    bed.push({ across, y: bottom });
  }
  // A step of the land becomes a rapid, never a second fall.
  for (let k = count - 1; k > 0; k--)
    bed[k]!.y = Math.max(bed[k]!.y, bed[k + 1]!.y - (RAPID_SLOPE * length) / count);
  const bedAt = (out: number) => {
    const f = clamp((edge - out) / length) * count;
    const k = Math.min(Math.floor(f), count - 1);
    const [a, b] = [bed[k]!, bed[k + 1]!];
    return { across: mix(a.across, b.across, f - k), y: mix(a.y, b.y, f - k) };
  };
  const stream = bed.map(({ across, y: bottom }, k): Vec => {
    const [x, z] = point(edge - (k / count) * length, across);
    return [x, bottom + DEPTH_M, z];
  });
  stream.reverse();
  const [footX, footZ] = point(landing, 0);
  const plan: CoastFallPlan = {
    lip: stream.at(-1)!,
    foot: [footX, footY, footZ],
    stream,
    width,
    dirX,
    dirZ,
    begins,
    even: true,
  };
  const brook = feeds || inPool ? [] : brookOf(prop, landing, waterLevelAt);
  const fed = above ? above.plan.width : null;
  return { prop, plan, brook, edge, landing, start, above: above?.prop ?? null, fed, bedAt };
}

/**
 * The falls of the mountains, the upper one of two always before the lower one. `landAt` = the drawn land, the mountains around the zone
 * included; `baseAt` = the height a fall is measured from (its prop stands there). Pure.
 */
export function planCliffFalls(
  props: readonly MapProp[],
  landAt: HeightAt,
  baseAt: HeightAt,
  waterLevelAt: HeightAt,
): CliffFall[] {
  const falls = mountainFalls(props);
  /** The fall that stands behind this one and pours the same way. */
  const aboveOf = (prop: MapProp): MapProp | undefined =>
    falls.find((other) => {
      const [dx, dz] = [other.x - prop.x, other.z - prop.z];
      const behind = -(dx * Math.sin(prop.rot) + dz * Math.cos(prop.rot));
      const distance = Math.hypot(dx, dz);
      return other !== prop && distance < FEEDS_M && behind > distance * 0.8;
    });
  const done = new Map<MapProp, CliffFall>();
  const plan = (prop: MapProp): CliffFall => {
    const ready = done.get(prop);
    if (ready) return ready;
    const upper = aboveOf(prop);
    const above = upper ? plan(upper) : null;
    const feeds = falls.some((other) => aboveOf(other) === prop);
    const own = planCliffFall(prop, landAt, baseAt(prop.x, prop.z), waterLevelAt, above, feeds);
    // The upper water falls into the stream that begins there.
    if (above) {
      const [x, , z] = above.plan.foot;
      const level = own.plan.stream[0]![1];
      done.set(above.prop, { ...above, plan: { ...above.plan, foot: [x, level, z] } });
    }
    done.set(prop, own);
    return own;
  };
  for (const prop of falls) plan(prop);
  return [...done.values()];
}

/** Whether a mountain fall, its stream or its brook runs nearer than `aside` metres to a point: nothing the client adds stands there. Pure. */
export function fallCorridor(
  props: readonly MapProp[],
  aside = 5,
): (x: number, z: number) => boolean {
  const falls = mountainFalls(props).map((prop) => ({
    prop,
    half: propSize(prop).width / 2 + aside,
  }));
  return (x, z) =>
    falls.some(({ prop, half }) => {
      const [dx, dz] = [x - prop.x, z - prop.z];
      const [dirX, dirZ] = [Math.sin(prop.rot), Math.cos(prop.rot)];
      const out = dx * dirX + dz * dirZ;
      return Math.abs(dx * dirZ - dz * dirX) < half && out > -BEHIND_M && out < BROOK_M;
    });
}

/** The boiling water at a foot reaches so far (shares of the width of the fall: beside it, before and behind it). */
export const FOAM_ACROSS = 0.68;
export const FOAM_ALONG = 0.4;
/** Nor does it climb higher than this over the water it lies on (m, least and most): the rock behind it ends it in a ragged line. */
const FOAM_RISE_M: readonly [number, number] = [0.35, 0.6];

/** Whether a point lies in the water a fall leaves at its foot: nothing grows there. Pure. */
export function fallWater(falls: readonly CliffFall[]): (x: number, z: number) => boolean {
  const wet = falls.flatMap(({ plan: { foot, width, dirX, dirZ }, brook }) => [
    { x: foot[0] + dirX * width * 0.1, z: foot[2] + dirZ * width * 0.1, radius: width * 0.52 },
    ...brook.map(([x, z]) => ({ x, z, radius: width * BROOK_HALF + 0.35 })),
  ]);
  return (x, z) => wet.some((at) => Math.hypot(x - at.x, z - at.z) < at.radius);
}

/** Height of the foam at the foot of a fall: on the land, or on the stream of the fall below that begins there. Pure. */
export function foamLevel(landAt: HeightAt, foot: Vec, below: CliffFall | undefined): HeightAt {
  if (!below) {
    return (x, z) => {
      const near = [-0.5, 0, 0.5].flatMap((o) => [landAt(x + o, z), landAt(x, z + o)]);
      const rise = mix(FOAM_RISE_M[0], FOAM_RISE_M[1], valueNoise(x / 0.8, z / 0.8, 927));
      return Math.min(Math.max(...near) + 0.13, foot[1] + rise);
    };
  }
  const { prop, bedAt } = below;
  return (x, z) => {
    const out = (x - prop.x) * Math.sin(prop.rot) + (z - prop.z) * Math.cos(prop.rot);
    return Math.max(landAt(x, z) + 0.16, bedAt(out).y + DEPTH_M + 0.06);
  };
}

// --- the rock ------------------------------------------------------------------------------------

export interface FallCliffArrays {
  readonly positions: Float32Array;
  readonly shades: Float32Array;
  /** 0 dry … 1 wet, per vertex. */
  readonly wet: Float32Array;
  /** Normal of the land under it and how far the rock takes its look (0 … 1, at the rim of the skin), per vertex. */
  readonly land: Float32Array;
  readonly index: Uint32Array;
}

/** Columns across the fall, metres between two rows of the bed and of the wall. */
export const CLIFF_COLUMNS = 39;
const BED_ROW_M = 1.1;
const WALL_ROW_M = 1.6;
/** Beyond its strength the skin sinks so far into the land (m). */
const SINK_M = 0.9;
/** The skin runs back into the mountain at most this far behind the edge (m). */
const WRAP_M = 14;
/** Height of the banks at the edge and along the stream (m): the water comes out of a notch. */
const NOTCH_M = 2.6;
const BANK_M = 0.7;
/** The buttresses beside the water stand out so far (m, least and most). */
const BUTTRESS_M: readonly [number, number] = [0.5, 2.8];
/** The rock ends this far before a cell somebody may stand in (m). */
const OPEN_M = 0.7;

/** Rock under and beside the water of every fall: one skin per fall. Pure. */
export function buildFallCliff(
  falls: readonly CliffFall[],
  landAt: HeightAt,
  isOpen: IsOpen = () => false,
): FallCliffArrays {
  const positions: number[] = [];
  const shades: number[] = [];
  const wet: number[] = [];
  const lands: number[] = [];
  const index: number[] = [];
  /** A broken block; `flat` = its height to its width. */
  const stone = (
    x: number,
    y: number,
    z: number,
    radius: number,
    seed: number,
    flat: number,
    wetness: number,
  ) => {
    blockFaces(seed, 13).forEach(({ points }, f) => {
      const shade = 0.8 + 0.28 * valueNoise(f * 2.3, seed * 1.7, 922);
      const first = positions.length / 3;
      for (const [px, py, pz] of points) {
        positions.push(x + px * radius, y + py * radius * flat, z + pz * radius);
        shades.push(shade);
        wet.push(wetness);
        lands.push(0, 1, 0, 0);
      }
      for (let i = 1; i + 1 < points.length; i++) index.push(first, first + i, first + i + 1);
    });
  };
  for (const fall of falls) {
    const { prop, plan, brook, edge, landing, start, fed, bedAt } = fall;
    const { width } = plan;
    const point = pointOf(prop);
    const land = (out: number, across: number) => landAt(...point(out, across));
    const push = (
      out: number,
      across: number,
      y: number,
      shade: number,
      wetness: number,
      strength: number,
    ) => {
      const [x, z] = point(out, across);
      positions.push(x, y, z);
      shades.push(shade);
      wet.push(clamp(wetness));
      // Towards its rim it looks like the land it sinks into.
      const [dx, dz] = [
        landAt(x - 1.5, z) - landAt(x + 1.5, z),
        landAt(x, z - 1.5) - landAt(x, z + 1.5),
      ];
      const l = Math.hypot(dx, 3, dz);
      lands.push(dx / l, 3 / l, dz / l, 1 - smooth(0.2, 0.85, strength));
    };
    const lipY = bedAt(edge).y;
    const drop = lipY - plan.foot[1];
    const seed = Math.round(prop.x + prop.z) % 97;
    /** The more of the edge the rock has to build itself, the wider it stands. */
    const built = Math.max(lipY - land(edge, 0), 0);
    const reach = width / 2 + 5 + Math.min(built, 14) * 0.75;
    const length = edge - start;
    /** Half of the skin so far from the edge. */
    const halfAt = (out: number) => {
      const back = edge - out;
      const stream = streamHalf(plan, 1 - back / length, 0) + 4;
      const basin = fed === null ? 0 : (fed / 2 + 4) * (1 - smooth(6, 13, out - start));
      return mix(Math.max(stream, basin), reach, 1 - smooth(4, 13, back));
    };
    const columns = Array.from(
      { length: CLIFF_COLUMNS },
      (_, i) => (i / (CLIFF_COLUMNS - 1)) * 2 - 1,
    );
    // The front of the rock: from the edge down to the land, at its sides back into the mountain at every height.
    const walls = columns.map((u) => {
      const across = u * reach;
      // Where the land reaches a height: the farthest point out that is as high.
      const profile: number[] = [];
      for (let out = landing + 5; out > edge - WRAP_M; out -= 0.2) profile.push(land(out, across));
      const reaches = (y: number) => {
        const k = profile.findIndex((ground) => ground >= y);
        return k < 0 ? edge - WRAP_M : landing + 5 - k * 0.2;
      };
      let free = landing + 5;
      for (let out = edge; out < free; out += 0.2)
        if ([-0.6, 0, 0.6].some((o) => isOpen(...point(out, across + o)))) free = out - OPEN_M;
      const strength = 1 - smooth(0.4, 1, Math.abs(u));
      const frontAt = (y: number) => {
        const down = clamp((lipY - y) / drop);
        const flight = edge + flown(lipY - y);
        const { share: block, tone } = broken(across + seed, y);
        // Broad forms under the blocks: a wall that is all chips looks like crumpled paper from afar.
        const share = mix(block, valueNoise((across + seed) / 5.5, y / 9, 924), 0.6);
        // Straight from the edge to the foot, behind the bow of the water, never in the land.
        const behind = reaches(y);
        const plain = edge + (landing - edge - 1.1) * down + 0.5 * (share - 0.5);
        const wall = Math.min(Math.max(plain, behind + 0.3), flight - 0.3 - 0.7 * down);
        const niche = width * (0.34 + 0.24 * down) + 0.5;
        const beside = smooth(niche - 0.4, niche + 2.2, Math.abs(across));
        const out =
          Math.max(wall, mix(wall, behind + 0.3, beside)) +
          beside * mix(BUTTRESS_M[0], BUTTRESS_M[1], share);
        return {
          out: Math.min(mix(behind - SINK_M, out, strength), free),
          shade: (0.92 + 0.16 * tone) * (0.76 + 0.46 * share),
          wetness: 1.1 - smooth(0, 3.4, Math.abs(across) - niche + 0.6),
        };
      };
      // The bed ends where the front begins: at its sides that is far behind the edge, never a ledge in the air.
      const under = 1 - smooth(width * 0.3, width * 0.3 + 1.5, Math.abs(across));
      const crest = mix(Math.min(frontAt(lipY + 0.6).out, edge), edge + 0.1, under);
      const bottomOut = frontAt(plan.foot[1]).out;
      const bottomY = Math.min(land(bottomOut, across), land(bottomOut + 0.6, across)) - 0.7;
      return { across, strength, frontAt, crest, bottomY };
    });
    const base = positions.length / 3;
    // The bed, from where the stream begins to the edge.
    const bedRows = Math.max(6, Math.round(length / BED_ROW_M));
    const tops: number[] = [];
    for (let row = 0; row <= bedRows; row++) {
      const t = row / bedRows;
      const along = start - 1.5 + (edge - start + 1.5) * t;
      const { across: middle, y: bottom } = bedAt(along);
      const half = halfAt(along);
      const water =
        fed === null
          ? streamHalf(plan, t, t * length)
          : Math.max(
              streamHalf(plan, t, t * length),
              fed * 0.42 * (1 - smooth(5, 10, along - start)),
            );
      const notch = mix(BANK_M, NOTCH_M, smooth(7, 1, edge - along));
      for (const [i, u] of columns.entries()) {
        const out = along - (edge - walls[i]!.crest) * smooth(0.25, 1, t);
        const across = middle + u * half;
        const aside = Math.abs(across - middle);
        const ground = land(out, across);
        const [x, z] = point(out, across);
        const lump = valueNoise(x / 1.7, z / 1.7, 921);
        const bank = smooth(water + 0.1, water + 1.5, aside) * notch * (0.35 + 1.1 * lump);
        const strength = 1 - smooth(mix(0.55, 0.4, smooth(0.4, 1, t)), 1, Math.abs(u));
        const rock = Math.max(ground + 0.25 + 0.3 * lump, bottom + bank + 0.12 * (lump - 0.5));
        const y = mix(ground - SINK_M, rock, strength);
        const wetness = 1.15 - smooth(0.3, 2.2, aside - water);
        push(out, across, y, 0.78 + 0.3 * lump, wetness, strength);
        if (row === bedRows) tops.push(y);
      }
    }
    // The wall, from the edge down to the land.
    const wallRows = Math.max(8, Math.round(drop / WALL_ROW_M));
    for (let row = 1; row <= wallRows; row++) {
      const t = row / wallRows;
      for (const [i, { across, strength, frontAt, bottomY }] of walls.entries()) {
        const y = mix(tops[i]!, Math.min(bottomY, tops[i]!), t);
        const { out, shade, wetness } = frontAt(y);
        // On a ledge of the land the rim lies under it, too.
        const under = land(out, across) - SINK_M * (1 - strength * 4);
        push(out, across, strength < 0.25 ? Math.min(y, under) : y, shade, wetness, strength);
      }
    }
    for (let row = 0; row < bedRows + wallRows; row++)
      for (let i = 0; i + 1 < CLIFF_COLUMNS; i++) {
        const a = base + row * CLIFF_COLUMNS + i;
        const [b, c, d] = [a + 1, a + CLIFF_COLUMNS, a + CLIFF_COLUMNS + 1];
        // The diagonal turns from quad to quad, so no direction runs through the whole rock.
        if ((row + i) % 2) index.push(a, c, b, b, c, d);
        else index.push(a, c, d, a, d, b);
      }
    // Blocks that broke off: at the foot beside the water, along the stream and round its spring.
    const blocks: [out: number, across: number, radius: number][] = [
      [landing - 0.6, width * 0.56 + 1.1, 1.7],
      [landing + 0.9, width * 0.5 + 0.6, 0.9],
      [landing - 0.4, -width * 0.56 - 1.3, 1.9],
      [landing + 1.1, -width * 0.52 - 0.4, 0.8],
    ];
    for (let k = 1; k < length / 4; k++) {
      const out = edge - 1.5 - k * 4;
      if (out < start) break;
      const { across } = bedAt(out);
      const side = k % 2 ? 1 : -1;
      const half = streamHalf(plan, 1 - (edge - out) / length, 0);
      blocks.push([out, across + side * (half + 1), 0.5 + 0.5 * valueNoise(k * 3.7, seed, 923)]);
    }
    for (const [k, [out, across, radius]] of blocks.entries()) {
      const [x, z] = point(out, across);
      const around = Array.from({ length: 12 }, (_, i) => (i / 12) * Math.PI * 2);
      if (around.some((a) => isOpen(x + Math.cos(a) * radius, z + Math.sin(a) * radius))) continue;
      const onBed = out < edge ? bedAt(out).y + 0.3 : -Infinity;
      const y = Math.max(landAt(x, z), onBed) + radius * 0.25;
      stone(x, y, z, radius, seed + k * 31, 0.8, out < edge ? 0.4 : 0.75);
    }
    // Flat stones along the brook, half in the ground: one steps over them.
    for (const [k, [x, z]] of brook.entries()) {
      if (k < 1 || k % 2 || k > brook.length - 4) continue;
      const [bx, bz] = brook[k - 1]!;
      const l = Math.hypot(x - bx, z - bz) || 1;
      const side = k % 4 ? 1 : -1;
      const off = side * (width * BROOK_HALF * 0.95 + 0.7 * valueNoise(k * 1.9, seed, 925));
      const [sx, sz] = [x + ((z - bz) / l) * off, z - ((x - bx) / l) * off];
      const radius = 0.28 + 0.34 * valueNoise(k * 2.7, seed, 926);
      stone(sx, landAt(sx, sz) + 0.02, sz, radius, seed + k * 17, 0.36, 0.7);
    }
  }
  return {
    positions: Float32Array.from(positions),
    shades: Float32Array.from(shades),
    wet: Float32Array.from(wet),
    land: Float32Array.from(lands),
    index: Uint32Array.from(index),
  };
}

// --- the water -----------------------------------------------------------------------------------

/**
 * The land as it is drawn, or a little over it: triangles between vertices one metre apart, whichever way a square of them is cut. Between them
 * the land itself lies up to a hand lower. Pure.
 */
export function drawnLand(landAt: HeightAt): HeightAt {
  return (x, z) => {
    const [i, j] = [Math.floor(x), Math.floor(z)];
    const [u, v] = [x - i, z - j];
    const [a, b, c, d] = [landAt(i, j), landAt(i + 1, j), landAt(i, j + 1), landAt(i + 1, j + 1)];
    const one =
      u + v < 1 ? a + (b - a) * u + (c - a) * v : d + (c - d) * (1 - u) + (b - d) * (1 - v);
    const other = u > v ? a + (b - a) * u + (d - b) * v : a + (d - c) * u + (c - a) * v;
    return Math.max(one, other);
  };
}

/** The stream, the drop and the brook of one fall as one mesh. Pure. */
export function buildCliffWater(
  { plan, brook }: CliffFall,
  landAt: HeightAt,
  waterLevelAt: HeightAt,
): CoastFallArrays {
  const fall = buildCoastFall(plan);
  const surfaceAt = landOrWater(landAt, waterLevelAt);
  // The strands end in the land or the pool they fall on, wherever it lies, and never above it.
  const positions = [...fall.positions];
  for (let v = 0; v < positions.length; v += 3) {
    if (fall.info[v]! < 0.999) continue;
    positions[v + 1] = Math.min(
      positions[v + 1]!,
      surfaceAt(positions[v]!, positions[v + 2]!) - 0.1,
    );
  }
  if (brook.length === 0) return { ...fall, positions: Float32Array.from(positions) };
  const run = [...fall.run];
  const info = [...fall.info];
  const normals = [...fall.normals];
  const index = [...fall.index];
  // The land under it, a little too high everywhere, then evened out: no bump of it comes through the water and none folds it.
  const points = brook.map(([x, z], k) => {
    const before = brook[Math.max(k - 1, 0)]!;
    const after = brook[Math.min(k + 1, brook.length - 1)]!;
    const [dx, dz] = [after[0] - before[0], after[1] - before[1]];
    const l = Math.hypot(dx, dz) || 1;
    const t = k / (brook.length - 1);
    const half =
      plan.width *
      BROOK_HALF *
      (1.35 - 0.35 * smooth(0, 0.3, t) + 0.12 * Math.sin(k * STEP_M * 0.95));
    return Array.from({ length: BROOK_COLUMNS + 1 }, (_, i): [number, number, number, number] => {
      const u = (i / BROOK_COLUMNS) * 2 - 1;
      return [x + (dz / l) * u * half, z - (dx / l) * u * half, u, half];
    });
  });
  const drawn = drawnLand(landAt);
  const highest = plan.foot[1] + 0.15;
  let levels = points.map((row) =>
    row.map(([px, pz]) => {
      const near = [-0.6, -0.3, 0, 0.3, 0.6].flatMap((o) =>
        [-0.6, -0.3, 0, 0.3, 0.6].map((p) => drawn(px + o, pz + p)),
      );
      return Math.min(Math.max(...near), highest);
    }),
  );
  const own = levels;
  for (let pass = 0; pass < 6; pass++)
    levels = levels.map((row, k) =>
      row.map((y, i) => {
        const [a, b] = [levels[Math.max(k - 1, 0)]!, levels[Math.min(k + 1, levels.length - 1)]!];
        const [c, d] = [row[Math.max(i - 1, 0)]!, row[Math.min(i + 1, BROOK_COLUMNS)]!];
        return (2 * y + a[i]! + b[i]! + c + d) / 6;
      }),
    );
  let metres = 0;
  brook.forEach(([x, z], k) => {
    const before = brook[Math.max(k - 1, 0)]!;
    if (k > 0) metres += Math.hypot(x - before[0], z - before[1]);
    const t = k / (brook.length - 1);
    const base = positions.length / 3;
    for (let i = 0; i <= BROOK_COLUMNS; i++) {
      const [px, pz, u, half] = points[k]![i]!;
      const level = waterLevelAt(px, pz);
      // On the land all along, at its banks no higher than they are; its last row dives into the water it runs to.
      const even = Math.min(
        Math.max(levels[k]![i]!, own[k]![i]! - 0.01) + 0.1,
        drawn(px, pz) + 0.32,
      );
      const shallow = mix(even, Math.min(own[k]![i]! + 0.02, even), smooth(0.8, 1, Math.abs(u)));
      // Over the bank between it and the water it runs to, never under it.
      const y = Number.isFinite(level) ? Math.max(level + 0.05, shallow) : shallow;
      positions.push(
        px,
        k === brook.length - 1 ? Math.min(y, (Number.isFinite(level) ? level : shallow) - 0.2) : y,
        pz,
      );
      run.push(u * half, half, plan.stream.length * 0.3 + metres / STREAM_MPS);
      // Shallow, and lost in the water it runs to.
      info.push(-0.16, 0.8 * (1 - smooth(0.72, 1, t)), 5);
      normals.push(0, 1, 0);
      if (k === 0 || i === BROOK_COLUMNS) continue;
      const a = base - (BROOK_COLUMNS + 1) + i;
      const b = a + BROOK_COLUMNS + 1;
      index.push(a, b, b + 1, a, b + 1, a + 1);
    }
  });
  return {
    positions: Float32Array.from(positions),
    run: Float32Array.from(run),
    info: Float32Array.from(info),
    normals: Float32Array.from(normals),
    index: Uint32Array.from(index),
  };
}
