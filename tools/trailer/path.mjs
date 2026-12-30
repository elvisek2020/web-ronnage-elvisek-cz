// Where the camera is at which time (docs/trailer-tools.md). Pure numbers: the same path gives the same film.

const FIELDS = ['x', 'y', 'z', 'look', 'tilt', 'dist', 'fov'];
const ANGLES = new Set(['look']);

/**
 * Share of the way at `t` (0 to 1) when the first and the last `ease` of the time are a start and a stop. Between them the
 * speed is even, so the piece that ends up in the film neither starts nor stops.
 */
export function progress(t, ease) {
  const at = Math.min(1, Math.max(0, t));
  const e = Math.min(0.5, Math.max(0, ease));
  if (e === 0) return at;
  // Speed grows as a smooth step; its integral over the start is half of the start.
  const start = (x) => e * (x ** 3 - x ** 4 / 2);
  const whole = 1 - e;
  if (at < e) return start(at / e) / whole;
  if (at > 1 - e) return 1 - start((1 - at) / e) / whole;
  return (at - e / 2) / whole;
}

/** The angle next to `from` that means the same as `to`, so a turn never goes the long way round. */
const near = (from, to) => from + ((((to - from) % 360) + 540) % 360) - 180;

/** Values that grow by one step per key: a gentle curve through all keys (Catmull-Rom), a straight line between two. */
function through(values, u) {
  const last = values.length - 1;
  if (last === 0) return values[0];
  const i = Math.min(last - 1, Math.floor(u * last));
  const f = u * last - i;
  const [b, c] = [values[i], values[i + 1]];
  const a = values[i - 1] ?? 2 * b - c;
  const d = values[i + 2] ?? 2 * c - b;
  return b + (f * (c - a + f * (2 * a - 5 * b + 4 * c - d + f * (3 * (b - c) + d - a)))) / 2;
}

/** Every key with every number: what a key leaves out is as in the key before it. */
export function fullKeys(keys) {
  const full = [];
  for (const key of keys) {
    const before = full.at(-1);
    const next = {};
    for (const field of FIELDS) {
      const value = key[field] ?? before?.[field];
      if (!Number.isFinite(value)) throw new Error(`the first key of the path has no ${field}`);
      next[field] = before && ANGLES.has(field) ? near(before[field], value) : value;
    }
    full.push(next);
  }
  if (full.length === 0) throw new Error('a path without a key');
  return full;
}

/** The pose at `t` (0 to 1 of the whole film) on a way of `fullKeys`. */
export function poseAt(keys, t, ease) {
  const u = progress(t, ease);
  return Object.fromEntries(
    FIELDS.map((field) => [
      field,
      through(
        keys.map((key) => key[field]),
        u,
      ),
    ]),
  );
}
