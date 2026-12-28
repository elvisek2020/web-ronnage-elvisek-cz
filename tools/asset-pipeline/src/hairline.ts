/**
 * The person (20261228): where short hair and a beard meet the skin.
 *
 * The haircuts of the pack are shells that dive into the head: what one sees is a ragged line where two meshes cross. Here the
 * shell is laid down onto the skin instead, its lumps are evened out, and the alpha of its colour says how much of it is still
 * hair (0 = skin), so that the client can let one turn into the other (`person-material.ts`).
 */
import type { Primitive } from '@gltf-transform/core';
import { trianglesOf } from './face';

type Point = readonly [number, number, number];

export interface HairlineRecipe {
  /** So far from its end, along the shell, the hair is all hair (m). */
  readonly full_m: number;
  /** The hair keeps this share of its height, at the most `most_m`. */
  readonly keep: number;
  /** Rounds that even out the height of neighbours. */
  readonly even: number;
  /** Rounds that straighten the line it ends on: the pack has teeth and corners there. */
  readonly straight: number;
  /** Edges farther from the skin than this hang free: they stay as they are (m). */
  readonly free_m: number;
  /** Joints the hair may hang on (their numbers); absent = those of the skin. The others are bound a little differently in the packs. */
  readonly on?: ReadonlySet<number>;
}

const sub = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Point, b: Point): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const along = (a: Point, b: Point, share: number): Point => [
  a[0] + b[0] * share,
  a[1] + b[1] * share,
  a[2] + b[2] * share,
];
const cross = (a: Point, b: Point): Point => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const unit = (a: Point): Point => {
  const long = Math.hypot(...a) || 1;
  return [a[0] / long, a[1] / long, a[2] / long];
};

/** Joint and share: what a point hangs on. */
type Hold = readonly (readonly [number, number])[];

interface Facet {
  /** Of the corners; empty = the skin has no joints. */
  readonly holds: readonly Hold[];
  readonly corners: readonly [Point, Point, Point];
  readonly normals: readonly [Point, Point, Point];
  readonly middle: Point;
  readonly radius: number;
}

/** Shares of the corners at the place of a triangle nearest to a point (Ericson, Real-Time Collision Detection 5.1.5). */
export function nearestShares(p: Point, a: Point, b: Point, c: Point): [number, number, number] {
  const [ab, ac, ap] = [sub(b, a), sub(c, a), sub(p, a)];
  const [d1, d2] = [dot(ab, ap), dot(ac, ap)];
  if (d1 <= 0 && d2 <= 0) return [1, 0, 0];
  const bp = sub(p, b);
  const [d3, d4] = [dot(ab, bp), dot(ac, bp)];
  if (d3 >= 0 && d4 <= d3) return [0, 1, 0];
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return [1 - d1 / (d1 - d3), d1 / (d1 - d3), 0];
  const cp = sub(p, c);
  const [d5, d6] = [dot(ab, cp), dot(ac, cp)];
  if (d6 >= 0 && d5 <= d6) return [0, 0, 1];
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return [1 - d2 / (d2 - d6), 0, d2 / (d2 - d6)];
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    return [0, 1 - w, w];
  }
  const sum = va + vb + vc;
  return [va / sum, vb / sum, vc / sum];
}

/** What every corner of every triangle hangs on, in the order of `trianglesOf`. */
function holdsOf(prim: Primitive): Hold[][] {
  const [joints, weights] = [prim.getAttribute('JOINTS_0'), prim.getAttribute('WEIGHTS_0')];
  const indices = prim.getIndices()!;
  return Array.from({ length: Math.floor(indices.getCount() / 3) }, (_, t) =>
    joints && weights
      ? [0, 1, 2].map((k): Hold => {
          const i = indices.getScalar(t * 3 + k);
          const share = weights.getElement(i, []);
          return joints.getElement(i, []).map((joint, n) => [joint, share[n]!] as const);
        })
      : [],
  );
}

/** Three holds mixed by the shares of a place between them, the four strongest joints. */
function mixed(holds: readonly Hold[], shares: readonly number[], on?: ReadonlySet<number>): Hold {
  const sum = new Map<number, number>();
  holds.forEach((hold, k) => {
    for (const [joint, weight] of hold) sum.set(joint, (sum.get(joint) ?? 0) + weight * shares[k]!);
  });
  const list = [...sum]
    .filter(([joint, w]) => w > 0.004 && (on?.has(joint) ?? true))
    .sort((a, b) => b[1] - a[1]);
  const four = list.slice(0, 4);
  const all = four.reduce((total, [, w]) => total + w, 0);
  return four.map(([joint, w]) => [joint, w / all]);
}

/** The skin as facets with smooth normals. */
function facetsOf(prims: readonly Primitive[]): Facet[] {
  const triangles = prims.flatMap(trianglesOf);
  const holds = prims.flatMap(holdsOf);
  const key = (p: Point) => p.map((v) => Math.round(v * 1e5)).join();
  const normals = new Map<string, Point>();
  for (const [a, b, c] of triangles) {
    const n = cross(sub(b, a), sub(c, a));
    for (const p of [a, b, c]) normals.set(key(p), along(normals.get(key(p)) ?? [0, 0, 0], n, 1));
  }
  return triangles.map((corners, t) => {
    const [a, b, c] = corners;
    const middle: Point = [0, 1, 2].map((k) => (a[k]! + b[k]! + c[k]!) / 3) as unknown as Point;
    return {
      holds: holds[t]!,
      corners,
      normals: corners.map((p) => unit(normals.get(key(p))!)) as unknown as Facet['normals'],
      middle,
      radius: Math.max(...corners.map((p) => Math.hypot(...sub(p, middle)))),
    };
  });
}

interface Footing {
  /** Nearest place on the skin and what is up there. */
  readonly at: Point;
  readonly up: Point;
  /** How high the point is above it, below = negative (m). */
  readonly high: number;
  readonly hold: Hold;
}

function footingOf(p: Point, skin: readonly Facet[], on?: ReadonlySet<number>): Footing {
  let best = { far: Infinity, facet: skin[0]!, shares: [1, 0, 0] as [number, number, number] };
  let at: Point = p;
  for (const facet of skin) {
    if (Math.hypot(...sub(p, facet.middle)) - facet.radius > best.far) continue;
    const [a, b, c] = facet.corners;
    const shares = nearestShares(p, a, b, c);
    const q: Point = [0, 1, 2].map(
      (k) => a[k]! * shares[0] + b[k]! * shares[1] + c[k]! * shares[2],
    ) as unknown as Point;
    const far = Math.hypot(...sub(p, q));
    if (far < best.far) [best, at] = [{ far, facet, shares }, q];
  }
  const [l, m, n] = best.facet.normals;
  const up = unit(
    [0, 1, 2].map(
      (k) => l[k]! * best.shares[0] + m[k]! * best.shares[1] + n[k]! * best.shares[2],
    ) as unknown as Point,
  );
  const off = sub(p, at);
  return {
    at,
    up,
    high: Math.sign(dot(off, up)) * best.far,
    hold: mixed(best.facet.holds, best.shares, on),
  };
}

/** So high the end of the hair lies on the skin (m): enough for coarse triangles. */
const LIES_M = 0.0004;
/** The hair ends so much beyond the line it was seen to end on (share of the way to the next corner): it fades there. */
const PAST = 0.35;
/** Hair that dips so little under the skin is meant to be seen (the nape of the woman), it comes up (m). */
const UNDER_M = -0.0025;
/** Hair away from its end is at least this high (m). */
const LEAST_M = 0.0016;

const smooth = (from: number, to: number, x: number): number => {
  const t = Math.min(Math.max((x - from) / (to - from), 0), 1);
  return t * t * (3 - 2 * t);
};

/** Lays the hair `prim` onto the `skin`; positions of both in the same rest pose. */
export function layHair(
  prim: Primitive,
  skin: readonly Primitive[],
  recipe: HairlineRecipe,
  accessor: (colours: Uint8Array<ArrayBuffer>) => ReturnType<Primitive['getAttribute']>,
): void {
  const position = prim.getAttribute('POSITION')!;
  const indices = prim.getIndices()!;
  const facets = facetsOf(skin);
  // One place, one vertex: seams of the picture must not open.
  const ids = new Map<string, number>();
  const places: Point[] = [];
  const idOf = Array.from({ length: position.getCount() }, (_, i) => {
    const p = position.getElement(i, [0, 0, 0]) as unknown as Point;
    const key = p.map((v) => Math.round(v * 1e5)).join();
    if (!ids.has(key)) ids.set(key, places.push(p) - 1);
    return ids.get(key)!;
  });
  const corners = Array.from({ length: indices.getCount() }, (_, i) => idOf[indices.getScalar(i)]!);
  let feet = places.map((p) => footingOf(p, facets, recipe.on));
  const under = new Set(feet.flatMap(({ high }, i) => (high <= UNDER_M ? [i] : [])));
  // The skirt under the skin goes away; its uppermost corners come up to where the hair was seen to end, and a little farther.
  const seen = corners.filter((_, i) => {
    const first = i - (i % 3);
    return [0, 1, 2].some((k) => !under.has(corners[first + k]!));
  });
  const crossings = new Map<number, Point[]>();
  for (let i = 0; i < seen.length; i += 1) {
    const [a, b] = [seen[i]!, seen[i - (i % 3) + ((i + 1) % 3)]!];
    for (const [low, up] of [
      [a, b],
      [b, a],
    ] as const) {
      if (!under.has(low) || under.has(up)) continue;
      const [from, to] = [places[up]!, places[low]!];
      const share = (feet[up]!.high - UNDER_M) / (feet[up]!.high - feet[low]!.high);
      const at = along(from, sub(to, from), share + (1 - share) * PAST);
      crossings.set(low, [...(crossings.get(low) ?? []), at]);
    }
  }
  for (const [i, points] of crossings)
    places[i] = points.reduce<Point>((sum, p) => along(sum, p, 1 / points.length), [0, 0, 0]);
  const around = places.map(() => new Set<number>());
  const uses = new Map<string, number>();
  for (let i = 0; i + 2 < seen.length; i += 3) {
    for (let k = 0; k < 3; k += 1) {
      const [a, b] = [seen[i + k]!, seen[i + ((k + 1) % 3)]!];
      around[a]!.add(b);
      around[b]!.add(a);
      const edge = a < b ? `${a},${b}` : `${b},${a}`;
      uses.set(edge, (uses.get(edge) ?? 0) + 1);
    }
  }
  const beside = new Map<number, number[]>();
  for (const [edge, n] of uses) {
    if (n !== 1) continue;
    const [a, b] = edge.split(',').map(Number) as [number, number];
    beside.set(a, [...(beside.get(a) ?? []), b]);
    beside.set(b, [...(beside.get(b) ?? []), a]);
  }
  const ends = new Set(
    [...beside.keys(), ...under].filter(
      (i) => around[i]!.size > 0 && feet[i]!.high < recipe.free_m,
    ),
  );
  for (let round = 0; round < recipe.straight; round += 1) {
    const moved = new Map<number, Point>();
    for (const i of ends) {
      const next = beside.get(i) ?? [];
      if (next.length < 2) continue;
      const mean = next.reduce<Point>(
        (sum, k) => along(sum, places[k]!, 1 / next.length),
        [0, 0, 0],
      );
      moved.set(i, along(places[i]!, sub(mean, places[i]!), 0.5));
    }
    for (const [i, p] of moved) places[i] = p;
  }
  // Lumps are as much a matter of where the corners lie as of how high.
  const heights = feet.map(({ high }) => high);
  const near = (i: number) => around[i]!.size > 0 && heights[i]! < recipe.free_m;
  for (let round = 0; round < recipe.even; round += 1) {
    const moved = places.map((p, i): Point => {
      if (ends.has(i) || !near(i)) return p;
      const next = [...around[i]!].map((k) => places[k]!);
      const mean = next.reduce<Point>((sum, q) => along(sum, q, 1 / next.length), [0, 0, 0]);
      return along(p, sub(mean, p), 0.5);
    });
    moved.forEach((p, i) => (places[i] = p));
  }
  feet = places.map((p, i) => {
    if (!near(i)) return feet[i]!;
    const foot = footingOf(p, facets, recipe.on);
    return ends.has(i) ? foot : { ...foot, high: heights[i]! };
  });
  let high = feet.map((foot, i) => (ends.has(i) ? 0 : Math.max(foot.high, 0)));
  for (let round = 0; round < recipe.even; round += 1) {
    high = high.map((own, i) => {
      if (ends.has(i) || around[i]!.size === 0) return own;
      const mean = [...around[i]!].reduce((sum, k) => sum + high[k]!, 0) / around[i]!.size;
      return (own + mean) / 2;
    });
  }
  // The way from the end of the hair along the shell (Dijkstra without a heap: a few hundred vertices).
  const way = places.map((_, i) => (ends.has(i) ? 0 : Infinity));
  for (let changed = true; changed;) {
    changed = false;
    places.forEach((p, i) => {
      for (const k of around[i]!) {
        const far = way[k]! + Math.hypot(...sub(p, places[k]!));
        if (far < way[i]! - 1e-7) [way[i], changed] = [far, true];
      }
    });
  }
  const normal = prim.getAttribute('NORMAL')!;
  const [joints, weights] = [prim.getAttribute('JOINTS_0'), prim.getAttribute('WEIGHTS_0')];
  const colours = new Uint8Array(position.getCount() * 4).fill(255);
  for (let i = 0; i < position.getCount(); i += 1) {
    const id = idOf[i]!;
    const { at, up, high: was, hold } = feet[id]!;
    if (was > recipe.free_m) continue;
    const hair = smooth(0, recipe.full_m, way[id]!);
    // Thin hair is still hair: nowhere may the skin come through it.
    const now = LIES_M + Math.max(high[id]! * recipe.keep, LEAST_M * hair);
    position.setElement(i, [...along(at, up, now)]);
    colours[i * 4 + 3] = Math.round(255 * hair);
    // Short hair goes with the skin under it: a head that bends stretches the nape, and the skin would come out.
    if (joints && weights && hold.length > 0) {
      joints.setElement(
        i,
        [0, 1, 2, 3].map((n) => hold[n]?.[0] ?? 0),
      );
      weights.setElement(
        i,
        [0, 1, 2, 3].map((n) => hold[n]?.[1] ?? 0),
      );
    }
    // Where it is skin the light must fall as on the skin.
    const own = normal.getElement(i, [0, 0, 0]) as unknown as Point;
    normal.setElement(i, [
      ...unit(along([own[0] * hair, own[1] * hair, own[2] * hair], up, 1 - hair)),
    ]);
  }
  prim.setAttribute('COLOR_0', accessor(colours));
  indices.setArray(
    Uint16Array.from(
      Array.from({ length: indices.getCount() }, (_, i) => i)
        .filter((i) => [0, 1, 2].some((k) => !under.has(corners[i - (i % 3) + k]!)))
        .map((i) => indices.getScalar(i)),
    ),
  );
}
