/**
 * The build of a body (docs/modules/client-figure.md): one smooth map of the space around a figure in its rest pose (feet at 0, arms
 * straight out, facing +Z), made from the numbers of `content/visuals/figure.yaml`. Whatever is moved by it stays in its order: what
 * lay over something else still does, so skin, clothes, plates and cloaks of every family go along without knowing of each other.
 * Hands and the head are left alone, or grips, hair and helms would no longer fit. Pure.
 */
import type { BodyFigure, FigureCurve } from '@ronnage/content-schema';
import type { Vector3 } from 'three';

/** Curves are looked up in steps of this many metres. */
const STEP_M = 0.005;
/** So near to the middle the inner side of a leg stops moving sideways: left and right meet there (m). */
const MIDDLE_M = 0.04;

type Lookup = (at: number) => number;

/** A smooth curve through the points that never leaves the span of its neighbours (Fritsch and Carlson), as a table. */
export function curveOf(points: FigureCurve): Lookup {
  const count = points.length;
  const slopes = points.slice(1).map(([x, y], i) => (y - points[i]![1]) / (x - points[i]![0]));
  const tangents = points.map((_, i) => {
    const [before, after] = [slopes[i - 1], slopes[i]];
    if (before === undefined || after === undefined || before * after <= 0) return 0;
    const [h0, h1] = [points[i]![0] - points[i - 1]![0], points[i + 1]![0] - points[i]![0]];
    const [w0, w1] = [2 * h1 + h0, h1 + 2 * h0];
    return (w0 + w1) / (w0 / before + w1 / after);
  });
  const [first, last] = [points[0]![0], points[count - 1]![0]];
  const size = Math.ceil((last - first) / STEP_M) + 1;
  const step = (last - first) / (size - 1);
  let span = 0;
  const table = Float64Array.from({ length: size }, (_, k) => {
    const at = first + k * step;
    while (span < count - 2 && at > points[span + 1]![0]) span += 1;
    const [[x0, y0], [x1, y1]] = [points[span]!, points[span + 1]!];
    const h = x1 - x0;
    const t = Math.min(Math.max((at - x0) / h, 0), 1);
    const [t2, t3] = [t * t, t * t * t];
    return (
      (2 * t3 - 3 * t2 + 1) * y0 +
      (t3 - 2 * t2 + t) * h * tangents[span]! +
      (3 * t2 - 2 * t3) * y1 +
      (t3 - t2) * h * tangents[span + 1]!
    );
  });
  return (at) => {
    const place = (at - first) / step;
    if (!(place > 0)) return table[0]!;
    if (place >= size - 1) return table[size - 1]!;
    const k = Math.floor(place);
    return table[k]! + (table[k + 1]! - table[k]!) * (place - k);
  };
}

const ramp = (at: number, from: number, to: number): number => {
  const t = Math.min(Math.max((at - from) / (to - from), 0), 1);
  return t * t * (3 - 2 * t);
};

/** Share of the distance from the line of a limb: `girth` close to it, farther out everything comes nearer by the same way. */
function drawnIn(distance: number, girth: number, reach: number): number {
  if (distance < 1e-6) return girth;
  return 1 - ((1 - girth) * reach * (1 - Math.exp(-distance / reach))) / distance;
}

export interface FigureField {
  /** Moves a point of the rest pose (m) to where it is drawn. */
  readonly move: (point: Vector3) => Vector3;
  /** Height in the files → height drawn, in the middle of the body. */
  readonly height: (y: number) => number;
}

export function figureField({ arms, heights, legs, trunk }: BodyFigure): FigureField {
  const [top, bottom] = [heights.at(-1)![0], heights[0]![0]];
  const rises = curveOf(heights.map(([from, to]) => [from, to - from]));
  const height = (y: number) => (y <= bottom || y >= top ? y : y + rises(y));
  const width = curveOf(trunk.width);
  const depth = curveOf(trunk.depth);
  const middle = curveOf(trunk.middle);
  const line = curveOf(legs.line);
  const leg = curveOf(legs.girth);
  const arm = curveOf(arms.girth);
  return {
    height,
    move(point) {
      const { x, y, z } = point;
      const out = Math.abs(x);
      const share =
        ramp(out, arms.from_m[0], arms.from_m[1]) * ramp(y, arms.above_m[0], arms.above_m[1]);

      const [wide, deep, from] = [width(y), depth(y), middle(y)];
      let toX = x * wide;
      let toZ = from + (z - from) * deep;
      const thick = leg(y);
      if (thick !== 1) {
        const lineX = Math.sign(x) * legs.apart_m * wide;
        const lineZ = from + (line(y) - from) * deep;
        const [dx, dz] = [toX - lineX, toZ - lineZ];
        const less = drawnIn(Math.hypot(dx, dz), thick, legs.reach_m) - 1;
        toX += dx * less * ramp(out, 0, MIDDLE_M);
        toZ += dz * less;
      }
      let toY = height(y);

      if (share > 0) {
        const [dy, dz] = [y - arms.height_m, z - arms.z_m];
        const near = drawnIn(Math.hypot(dy, dz), arm(out), arms.reach_m);
        toX += (x - toX) * share;
        toY += (arms.height_m + dy * near - toY) * share;
        toZ += (arms.z_m + dz * near - toZ) * share;
      }
      return point.set(toX, toY, toZ);
    },
  };
}
