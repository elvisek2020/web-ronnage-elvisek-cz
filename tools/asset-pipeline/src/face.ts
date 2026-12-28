/**
 * The person (20261228): brows, lashes and lids of a head somebody looks at closely.
 *
 * The brows of the pack are thick slabs with a jagged end, and its lashes a mesh that floats above the lid or lies half inside
 * it. Both are laid anew onto the skin itself: thin sheets that follow the brow bone and the edge of the lid the eye really
 * shows. How much of a sheet is still hair and where it has become skin says the alpha of its colour (0 = skin), so neither
 * ends in a cut (`person-material.ts` in the client mixes the two).
 *
 * Metres, x to the left, y up, z ahead; one eye is made, the other one mirrored.
 */
import type { Document, Primitive } from '@gltf-transform/core';

type Point = readonly [number, number, number];
type Triangle = readonly [Point, Point, Point];

export interface FaceRecipe {
  /** The upper lid goes up and the lower one, too: a friendly look (m). */
  readonly lid_up_m: number;
  readonly lower_up_m: number;
  readonly lash: {
    /** Height of the dark line in the middle of the lid (m). */
    readonly high_m: number;
    /** How far it runs past the outer corner (m) and how far up it ends there. */
    readonly wing_m: number;
    readonly wing_up_m: number;
    /** Colour of the hair times this. */
    readonly paint: number;
  };
  readonly brow: {
    /** Height at the thickest place (m). */
    readonly high_m: number;
    /** All of it, and its inner end besides (m). */
    readonly up_m: number;
    readonly inner_up_m: number;
  };
}

interface Ball {
  readonly at: Point;
  readonly radius: number;
}

export interface Sheet {
  readonly position: number[];
  readonly normal: number[];
  /** Paint times 3 and the share that is hair (0–1). */
  readonly colour: number[];
  readonly index: number[];
}

const smooth = (from: number, to: number, x: number): number => {
  const t = Math.min(Math.max((x - from) / (to - from), 0), 1);
  return t * t * (3 - 2 * t);
};

export function trianglesOf(prim: Primitive): Triangle[] {
  const position = prim.getAttribute('POSITION')!;
  const indices = prim.getIndices();
  const count = indices?.getCount() ?? position.getCount();
  const at = (i: number) =>
    position.getElement(indices?.getScalar(i) ?? i, [0, 0, 0]) as unknown as Point;
  const out: Triangle[] = [];
  for (let i = 0; i + 2 < count; i += 3) out.push([at(i), at(i + 1), at(i + 2)]);
  return out;
}

/** The left eye (+x). */
function leftBall(eyes: readonly Triangle[]): Ball {
  const points = eyes.flat().filter(([x]) => x > 0);
  const [low, high] = [Math.min, Math.max].map((pick) =>
    [0, 1, 2].map((k) => points.reduce((best, p) => pick(best, p[k]!), points[0]![k]!)),
  ) as [number[], number[]];
  return {
    at: [0, 1, 2].map((k) => (low[k]! + high[k]!) / 2) as unknown as Point,
    radius: (high[1]! - low[1]!) / 2,
  };
}

/** Depth (z) of the foremost surface seen from the front at x, y; null = nothing there. */
function frontOf(triangles: readonly Triangle[], x: number, y: number): number | null {
  let best: number | null = null;
  for (const [a, b, c] of triangles) {
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
    if (Math.abs(area) < 1e-13) continue;
    const u = ((b[0] - x) * (c[1] - y) - (c[0] - x) * (b[1] - y)) / area;
    const v = ((c[0] - x) * (a[1] - y) - (a[0] - x) * (c[1] - y)) / area;
    if (u < -1e-6 || v < -1e-6 || u + v > 1 + 1e-6) continue;
    const z = u * a[2] + v * b[2] + (1 - u - v) * c[2];
    if (best === null || z > best) best = z;
  }
  return best;
}

/** Opens the lids: the skin over the upper one moves up along the ball, softly into the brow, the edge of the lower one a little. */
export function openLids(prim: Primitive, eyes: Primitive, recipe: FaceRecipe): void {
  const { at: middle, radius } = leftBall(trianglesOf(eyes));
  const position = prim.getAttribute('POSITION')!;
  const p = [0, 0, 0];
  for (let i = 0; i < position.getCount(); i += 1) {
    position.getElement(i, p);
    const across = Math.abs(Math.abs(p[0]!) - middle[0]) / radius;
    const up = (p[1]! - middle[1]) / radius;
    if (across > 1.1 || Math.abs(up) > 1.3 || p[2]! < middle[2] - radius * 0.2) continue;
    const share = 1 - smooth(0.25, 1.05, across);
    const above = smooth(-0.05, 0.08, up) * (1 - smooth(0.4, 1.15, up));
    const below = smooth(-0.2, -0.32, up) * (1 - smooth(-0.55, -1.1, up));
    p[1]! += share * (recipe.lid_up_m * above + recipe.lower_up_m * below);
    position.setElement(i, p);
  }
}

/** A grid of points as a sheet that faces ahead, with normals of its own. */
function sheetOf(
  rows: readonly (readonly Point[])[],
  colourAt: (row: number, column: number) => readonly [number, number],
): Sheet {
  const sheet: Sheet = { position: [], normal: [], colour: [], index: [] };
  const wide = rows[0]!.length;
  const at = (row: number, column: number) =>
    rows[Math.min(Math.max(row, 0), rows.length - 1)]![Math.min(Math.max(column, 0), wide - 1)]!;
  rows.forEach((line, row) =>
    line.forEach((point, column) => {
      const [left, right] = [at(row, column - 1), at(row, column + 1)];
      const [below, above] = [at(row - 1, column), at(row + 1, column)];
      const a = [0, 1, 2].map((k) => right[k]! - left[k]!) as [number, number, number];
      const b = [0, 1, 2].map((k) => above[k]! - below[k]!) as [number, number, number];
      const n = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
      const long = (Math.hypot(...n) || 1) * Math.sign(n[2] || 1);
      sheet.position.push(...point);
      sheet.normal.push(...n.map((value) => value / long));
      const [paint, hair] = colourAt(row, column);
      sheet.colour.push(paint, paint, paint, hair);
      if (row + 1 === rows.length || column + 1 === wide) return;
      const i = row * wide + column;
      sheet.index.push(i, i + 1, i + wide + 1, i, i + wide + 1, i + wide);
    }),
  );
  return sheet;
}

const LASH_COLUMNS = 22;
/** Where along the lid the rows of the lashes lie: just under its edge, on it, the end of the dark line, the end of its shade. */
const LASH_ROWS = [-0.0004, 0.0002, 1, 2.1] as const;
/** So far ahead of the skin (m): enough for coarse triangles. */
const AHEAD_M = 0.0004;

/** The dark line along the upper lid. */
export function lashSheet(
  skin: readonly Triangle[],
  eyes: readonly Triangle[],
  { lash }: FaceRecipe,
): Sheet {
  const ball = leftBall(eyes);
  const reach = ball.radius * 1.6;
  const near = skin.filter((triangle) =>
    triangle.some(
      ([x, y, z]) =>
        Math.abs(x - ball.at[0]) < reach * 1.4 &&
        Math.abs(y - ball.at[1]) < reach &&
        z > ball.at[2] - ball.radius * 0.5,
    ),
  );
  const own = eyes.filter((triangle) => triangle[0][0] > 0);
  const seesEye = (x: number, y: number) =>
    (frontOf(own, x, y) ?? -1) > (frontOf(near, x, y) ?? -1);
  /** The highest place where the eye itself is seen, null = the lids are closed there. */
  const edgeAt = (x: number): number | null => {
    const step = ball.radius / 60;
    for (let y = ball.at[1] + ball.radius * 0.8; y > ball.at[1] - ball.radius * 0.8; y -= step)
      if (seesEye(x, y)) return y;
    return null;
  };
  const seen: [number, number][] = [];
  for (let x = ball.at[0] - reach; x <= ball.at[0] + reach; x += ball.radius / 60) {
    const y = edgeAt(x);
    if (y !== null) seen.push([x, y]);
  }
  const [from, to] = [seen[0]![0], seen.at(-1)![0]];
  // The corners of the mesh are steps; the lid is one curve.
  const curve = polynomial(seen, 4);
  const end = to + lash.wing_m;
  const depth = (x: number, y: number): number => {
    for (const down of [0, 0.0006, 0.0012, 0.002, 0.003]) {
      const z = frontOf(near, x, y + down);
      if (z !== null && !seesEye(x, y + down)) return z;
    }
    return frontOf(near, x, y) ?? ball.at[2] + ball.radius;
  };
  const columns = Array.from({ length: LASH_COLUMNS + 1 }, (_, i) => {
    const t = i / LASH_COLUMNS;
    const x = from + (end - from) * t;
    const past = lash.wing_m > 0 ? Math.max(0, (x - to) / lash.wing_m) : 0;
    const y = curve(Math.min(x, to)) + lash.wing_up_m * past ** 0.8;
    // Thin at the nose, fullest over the outer half, a point at its end.
    const high = lash.high_m * (0.35 + 0.65 * smooth(0, 0.6, t)) * (1 - 0.92 * smooth(0.8, 1, t));
    return { x, y, high, t };
  });
  const rows = LASH_ROWS.map((row) =>
    columns.map(({ x, y, high }): Point => {
      const h = y + (row < 0.01 ? Math.min(row, high * 0.3) : row * high);
      return [x, h, depth(x, Math.max(h, y + 0.0003)) + AHEAD_M];
    }),
  );
  return sheetOf(rows, (row, column) => {
    const { t } = columns[column]!;
    const ends = smooth(0, 0.14, t) * (1 - smooth(0.93, 1, t) * 0.75);
    return [lash.paint, [0.95, 1, 0.8, 0][row]! * ends];
  });
}

/** Least squares through points, as a function of x. */
function polynomial(points: readonly (readonly [number, number])[], degree: number) {
  const middle = points.reduce((sum, [x]) => sum + x, 0) / points.length;
  const half = Math.max(...points.map(([x]) => Math.abs(x - middle)));
  const n = degree + 1;
  const rows = Array.from({ length: n }, () => new Array<number>(n + 1).fill(0));
  for (const [x, y] of points) {
    const powers = Array.from({ length: n }, (_, k) => ((x - middle) / half) ** k);
    for (let i = 0; i < n; i += 1) {
      for (let k = 0; k < n; k += 1) rows[i]![k]! += powers[i]! * powers[k]!;
      rows[i]![n]! += powers[i]! * y;
    }
  }
  for (let i = 0; i < n; i += 1) {
    const best = rows.slice(i).reduce((a, b) => (Math.abs(b[i]!) > Math.abs(a[i]!) ? b : a));
    const at = rows.indexOf(best);
    [rows[i], rows[at]] = [rows[at]!, rows[i]!];
    for (let k = 0; k < n; k += 1) {
      if (k === i) continue;
      const share = rows[k]![i]! / rows[i]![i]!;
      for (let j = i; j <= n; j += 1) rows[k]![j]! -= share * rows[i]![j]!;
    }
  }
  const factors = rows.map((row, i) => row[n]! / row[i]!);
  return (x: number) => factors.reduce((sum, f, k) => sum + f * ((x - middle) / half) ** k, 0);
}

const BROW_COLUMNS = 18;
const BROW_ROWS = [-1, -0.62, 0, 0.62, 1] as const;
/** How far the middle of a brow stands off the skin (m). */
const BROW_BULGE_M = 0.0011;

/** One brow along the middle of that of the pack. */
export function browSheet(
  skin: readonly Triangle[],
  brows: readonly Triangle[],
  eyes: readonly Triangle[],
  { brow }: FaceRecipe,
): Sheet {
  const ball = leftBall(eyes);
  // The lashes of the pack are in the same mesh, lower.
  const own = brows.filter((triangle) =>
    triangle.every(([x, y]) => x > 0 && y > ball.at[1] + ball.radius * 0.48),
  );
  const points = own.flat();
  const [from, to] = [Math.min(...points.map(([x]) => x)), Math.max(...points.map(([x]) => x))];
  const near = skin.filter((triangle) =>
    triangle.some(([x, y, z]) => x > -0.01 && y > ball.at[1] && z > ball.at[2] - ball.radius * 2),
  );
  const middles: [number, number][] = [];
  for (let i = 1; i < 24; i += 1) {
    const x = from + ((to - from) * i) / 24;
    const seen: number[] = [];
    for (let y = ball.at[1]; y < ball.at[1] + ball.radius * 2.6; y += ball.radius / 60)
      if (frontOf(own, x, y) !== null) seen.push(y);
    if (seen.length > 0) middles.push([x, (seen[0]! + seen.at(-1)!) / 2]);
  }
  const curve = polynomial(middles, 3);
  const columns = Array.from({ length: BROW_COLUMNS + 1 }, (_, i) => {
    const t = i / BROW_COLUMNS;
    const x = from + (to - from) * (0.03 + 0.94 * t);
    const y = curve(x) + brow.up_m + brow.inner_up_m * (1 - smooth(0, 0.55, t));
    const high =
      (brow.high_m / 2) * (0.5 + 0.5 * smooth(0, 0.35, t)) * (1 - 0.8 * smooth(0.45, 1, t));
    return { x, y, high, t };
  });
  const rows = BROW_ROWS.map((row) =>
    columns.map(({ x, y, high }): Point => {
      const h = y + row * high;
      return [x, h, (frontOf(near, x, h) ?? 0) + 0.0003 + BROW_BULGE_M * (1 - row * row)];
    }),
  );
  return sheetOf(rows, (row, column) => {
    const { t } = columns[column]!;
    const ends = smooth(-0.03, 0.22, t) * (1 - smooth(0.86, 1, t));
    // Hairs lie side by side: a little lighter and darker along the brow.
    const strand = 0.94 + 0.06 * Math.cos(column * 2.4 + row * 1.3);
    return [strand, [0.12, 0.92, 1, 0.88, 0][row]! * ends];
  });
}

/** Puts `sheets` and their mirror images in the place of what a primitive has drawn; it hangs on the joint it hung on. */
export function replaceWith(doc: Document, prim: Primitive, sheets: readonly Sheet[]): void {
  const buffer = doc.getRoot().listBuffers()[0]!;
  const [joints, weights] = ['JOINTS_0', 'WEIGHTS_0'].map((name) => {
    const old = prim.getAttribute(name)!;
    return { old, first: old.getElement(0, [0, 0, 0, 0]) };
  }) as [{ old: ReturnType<Primitive['getAttribute']>; first: number[] }, { first: number[] }];
  const all: Sheet = { position: [], normal: [], colour: [], index: [] };
  for (const mirrored of [1, -1]) {
    for (const sheet of sheets) {
      const start = all.position.length / 3;
      const turned = (list: readonly number[]) => list.map((v, i) => (i % 3 ? v : v * mirrored));
      all.position.push(...turned(sheet.position));
      all.normal.push(...turned(sheet.normal));
      all.colour.push(...sheet.colour);
      for (let i = 0; i < sheet.index.length; i += 3) {
        const [a, b, c] = sheet.index.slice(i, i + 3) as [number, number, number];
        all.index.push(...(mirrored > 0 ? [a, b, c] : [a, c, b]).map((k) => k + start));
      }
    }
  }
  const count = all.position.length / 3;
  const every = (four: readonly number[]) => Array.from({ length: count }, () => four).flat();
  const accessor = (
    type: 'VEC3' | 'VEC4' | 'SCALAR',
    array: Float32Array<ArrayBuffer> | Uint8Array<ArrayBuffer> | Uint16Array<ArrayBuffer>,
  ) => doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  for (const name of prim.listSemantics()) prim.setAttribute(name, null);
  prim
    .setIndices(accessor('SCALAR', Uint16Array.from(all.index)))
    .setAttribute('POSITION', accessor('VEC3', Float32Array.from(all.position)))
    .setAttribute('NORMAL', accessor('VEC3', Float32Array.from(all.normal)))
    .setAttribute('JOINTS_0', accessor('VEC4', Uint8Array.from(every(joints.first))))
    .setAttribute('WEIGHTS_0', accessor('VEC4', Float32Array.from(every(weights.first))))
    .setAttribute(
      'COLOR_0',
      accessor('VEC4', Uint8Array.from(all.colour.map((v) => Math.round(v * 255)))).setNormalized(
        true,
      ),
    );
}
