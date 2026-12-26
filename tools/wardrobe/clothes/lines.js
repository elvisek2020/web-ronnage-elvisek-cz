// Lines of light on plates and cloth (family `keeper`, both classes): flat shapes for `emblem` and `lay`, in metres.

/** Outline of a line `wide` m broad through `points`, with mitred corners. */
export function band(points, wide) {
  const n = points.length;
  const side = (i, sign) => {
    const [a, b, c] = [points[Math.max(i - 1, 0)], points[i], points[Math.min(i + 1, n - 1)]];
    const unit = ([x0, y0], [x1, y1]) => {
      const l = Math.hypot(x1 - x0, y1 - y0) || 1;
      return [(x1 - x0) / l, (y1 - y0) / l];
    };
    const u = i > 0 ? unit(a, b) : unit(b, c);
    const v = i < n - 1 ? unit(b, c) : unit(a, b);
    const m = [-(u[1] + v[1]), u[0] + v[0]];
    const l = Math.hypot(...m) || 1;
    const k = (sign * wide) / 2 / Math.max((-m[0] * u[1] + m[1] * u[0]) / l, 0.4);
    return [b[0] + (m[0] / l) * k, b[1] + (m[1] / l) * k];
  };
  return [...points.map((_, i) => side(i, 1)), ...points.map((_, i) => side(n - 1 - i, -1))];
}
const rhomb = (w, h) => [
  [0, -h],
  [w, 0],
  [0, h],
  [-w, 0],
];
/** The sign on tabard and sleeves: an open rhomb, 1 high to each side. */
export const DIAMOND = { outer: rhomb(0.58, 1), inner: rhomb(0.36, 0.64) };
/** The fire of the lighthouse, 1 high around 0,0: the sign of the set. */
export const FIRE = {
  outer: [
    [0, -0.5],
    [0.2, -0.44],
    [0.33, -0.27],
    [0.35, -0.04],
    [0.24, 0.17],
    [0.22, 0.0],
    [0.13, 0.12],
    [0.13, 0.3],
    [0.03, 0.52],
    [-0.02, 0.3],
    [-0.14, 0.12],
    [-0.2, -0.02],
    [-0.24, 0.2],
    [-0.36, -0.04],
    [-0.34, -0.27],
    [-0.2, -0.44],
  ],
  inner: [
    [0, -0.4],
    [0.1, -0.24],
    [0, -0.02],
    [-0.1, -0.24],
  ],
};
