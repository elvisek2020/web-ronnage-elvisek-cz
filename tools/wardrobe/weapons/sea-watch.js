// The mace and the shield of the sea watch (T2, 26 December 2026), made of what the Bludice left: wet dark wood, tarred rope, brass and one drop of
// turquoise glass. Wood, rope and glass are cells of other pieces, so the atlas stays as it is.
import { add, lerp, Piece, table, unit } from './geo.js';
import { back, quarterBack } from './shield.js';

const BRASS = '#80591f';
const NAIL = '#96702e';
const TAR = '#2f1f13';
const GLASS = '#17a9a6';
/** Wet oak: the painted cudgel, much darker. */
const WET = 0.44;

/** Turns of a rope lying one above the other: [[y, r], ...]. */
const coil = (y0, y1, r, count) =>
  Array.from({ length: 2 * count + 1 }, (_, i) => [
    lerp(y0, y1, i / (2 * count)),
    i % 2 ? r : r * 0.86,
    i % 2 ? 1.1 : 0.55,
  ]);
/** A ball or a drop: `tall` = height / width of its upper half. */
const drop = (y, r, tall = 1) =>
  [-90, -60, -30, 0, 28, 52, 74, 90].map((deg) => {
    const a = (deg * Math.PI) / 180;
    return [y + Math.sin(a) * r * (deg > 0 ? tall : 1), Math.max(Math.cos(a) * r, 0.0004)];
  });

/** A block of a ship on a short haft: brass round it, four flukes of an anchor, the glass on top between three claws. */
export function seaMace(atlas) {
  const p = new Piece(atlas);
  const y = table([
    [-0.03, -0.1],
    [0.3, 0.09],
    [0.97, 0.34],
  ]);
  p.lathe({
    cell: 'cudgel',
    px: 0.002,
    y,
    sides: 8,
    at: [-0.025, 0.05, 0.14, 0.3, 0.45, 0.6, 0.78, 0.96],
    r: (a) => 0.0175 + 0.004 * a,
    wob: (a, w) => 1 + 0.05 * Math.sin(a * 40 + w),
    shade: WET,
  });
  p.turn({
    cell: 'trim',
    colour: BRASS,
    sides: 8,
    profile: [
      [-0.128, 0.0005],
      [-0.124, 0.014],
      [-0.112, 0.0235],
      [-0.1, 0.0235],
      [-0.092, 0.018],
    ],
  });
  p.turn({
    cell: 'rope',
    colour: TAR,
    sides: 8,
    repeat: 3,
    profile: coil(-0.088, 0.075, 0.0245, 7),
  });
  // Under the block: the end of the rope, wound tight.
  p.turn({
    cell: 'rope',
    colour: TAR,
    sides: 10,
    repeat: 3,
    profile: coil(0.262, 0.315, 0.036, 4),
  });
  const block = [
    [0.306, 0.028],
    [0.315, 0.056],
    [0.342, 0.0695],
    [0.4, 0.0815],
    [0.445, 0.0815],
    [0.503, 0.0695],
    [0.53, 0.056],
    [0.539, 0.026],
  ];
  p.turn({ cell: 'cudgel', sides: 12, repeat: 2, profile: block, shade: WET * 1.12 });
  const hoop = (a, b, r0, r1) =>
    p.turn({
      ...{ cell: 'trim', colour: BRASS, sides: 12 },
      profile: [
        [a, r0 - 0.004, 0.6],
        [a + 0.001, r0 + 0.0045],
        [b - 0.001, r1 + 0.0045],
        [b, r1 - 0.004, 0.6],
      ],
    });
  hoop(0.334, 0.361, 0.067, 0.0735);
  hoop(0.484, 0.511, 0.0735, 0.067);
  hoop(0.531, 0.549, 0.036, 0.033);
  // Four flukes: out of the belly, forward and up, each with its bill.
  for (let i = 0; i < 4; i += 1) {
    const a = ((i * 90 + 45) * Math.PI) / 180;
    const d = [Math.sin(a), 0, Math.cos(a)];
    const at = (r, h) => [d[0] * r, h, d[2] * r];
    p.tube({
      path: [
        { p: at(0.07, 0.414), r: 0.015 },
        { p: at(0.097, 0.411), r: 0.015 },
        { p: at(0.12, 0.427), r: 0.014 },
        { p: at(0.13, 0.457), r: 0.0165 },
        { p: at(0.126, 0.498), r: 0.0015 },
      ],
      out: () => d,
      ...{ cell: 'trim', colour: BRASS, sides: 6, flat: 0.75 },
    });
    // Nail heads between them.
    const b = a + Math.PI / 4;
    const e = [Math.sin(b), 0, Math.cos(b)];
    p.spike({
      ...{ o: [e[0] * 0.079, 0.423, e[2] * 0.079], dir: e, r: 0.015, h: 0.013, sides: 5 },
      ...{ colour: BRASS, cell: 'trim' },
    });
  }
  p.turn({ cell: 'gem', colour: GLASS, sides: 10, profile: drop(0.574, 0.031, 1.7), shade: 1.05 });
  for (let i = 0; i < 3; i += 1) {
    const a = ((i * 120 + 15) * Math.PI) / 180;
    const d = [Math.sin(a), 0, Math.cos(a)];
    p.tube({
      path: [
        { p: [d[0] * 0.027, 0.544, d[2] * 0.027], r: 0.0075 },
        { p: [d[0] * 0.0365, 0.567, d[2] * 0.0365], r: 0.0068 },
        { p: [d[0] * 0.032, 0.592, d[2] * 0.032], r: 0.0055 },
        { p: [d[0] * 0.022, 0.61, d[2] * 0.022], r: 0.001 },
      ],
      out: () => d,
      ...{ cell: 'trim', colour: BRASS, sides: 5 },
    });
  }
  return p.finish({ crease: 40 });
}

/** The lid of a hatch: six wet planks behind a brass hoop, tarred rope along it, two bands across, and a porthole one looks at the sea through. */
export function seaShield(atlas) {
  const p = new Piece(atlas);
  const R = 0.285;
  const half = (t) => R * Math.sqrt(1 - ((2 * t - 1) * 0.955) ** 2);
  const at = (s, t) => {
    const x = (2 * s - 1) * half(t);
    const h = (2 * t - 1) * R * 0.98;
    return [x, h, 0.083 + 0.062 * (1 - (x * x + h * h) / (R * R))];
  };
  const T = [0, 0.05, 0.14, 0.28, 0.5, 0.72, 0.86, 0.95, 1];
  const S = [0, 1 / 6, 1 / 3, 0.5, 2 / 3, 5 / 6, 1];
  const wood = (k, s, t) =>
    atlas.along('cudgel', lerp(0.1, 0.9, k % 2 ? t : 1 - t), lerp(0.12, 0.88, s));
  const front = T.map((t) => S.map((s) => ({ p: at(s, t), uv: wood(0, s, t), shade: WET })));
  // Planks: each its own piece of wood and its own height, dark joints between them.
  const TONES = [0.95, 1.12, 0.88, 1.05, 0.92, 1.1];
  for (let k = 0; k < 6; k += 1) {
    const lift = 0.0025 * ((k * 5) % 3);
    const group = p.group();
    p.grid(
      T.map((t) =>
        [0, 0.07, 0.93, 1].map((u, i) => {
          const q = at((k + u) / 6, t);
          const isJoint = i === 0 || i === 3;
          return {
            p: [q[0], q[1], q[2] + (isJoint ? -0.004 : lift)],
            uv: wood(k, u, t),
            shade: WET * TONES[k] * (isJoint ? 0.35 : 1),
          };
        }),
      ),
      ...['paint', group],
    );
  }
  back(p, atlas, front, { rim: '#5a4220', shell: '#3c2f24', horn: '#5a4220', strap: '#4c3322' });
  // Round the edge: brass outside, rope inside.
  const ring = (scale, z, count = 20) =>
    Array.from({ length: count + 1 }, (_, i) => {
      const a = (i / count) * 2 * Math.PI;
      const [x, h] = [Math.sin(a) * R * scale, Math.cos(a) * R * scale];
      return [x, h, 0.083 + 0.062 * (1 - scale * scale) + z];
    });
  const outward = (_, q) => unit([q[0], q[1], 0.06]);
  p.tube({
    path: ring(0.985, 0.001).map((q) => ({ p: q, r: 0.0165 })),
    ...{ out: outward, cell: 'trim', colour: BRASS, sides: 5, tip: false },
  });
  p.tube({
    path: ring(0.89, 0.007).map((q, i) => ({ p: q, r: 0.0135, tone: i % 2 ? 1.2 : 0.6 })),
    ...{ out: () => [0, 0, 1], cell: 'rope', colour: '#3d2817', sides: 4, tip: false },
  });
  // Two bands of brass across the planks, nailed.
  for (const t of [0.24, 0.76]) {
    const path = Array.from({ length: 6 }, (_, i) => {
      const q = at(lerp(0.045, 0.955, i / 5), t);
      return { p: add(q, [0, 0, 1], 0.0045), n: unit([q[0] * 1.4, q[1] * 1.4, 1]) };
    });
    p.strap({ path, wide: 0.036, thick: 0.0045, cell: 'trim', colour: BRASS, sink: 0.01 });
    for (const s of [0.14, 0.32, 0.68, 0.86]) {
      const q = at(s, t);
      p.spike({
        ...{ o: add(q, [0, 0, 1], 0.008), dir: unit([q[0], q[1], 1]), r: 0.0105, h: 0.009 },
        ...{ sides: 5, colour: NAIL, cell: 'trim' },
      });
    }
  }
  // The porthole.
  const axis = { o: [0, 0, 0.142], v: [0, 0, 1], u: [0, 1, 0], w: [1, 0, 0] };
  p.turn({
    ...{ cell: 'trim', colour: BRASS, sides: 12, axis },
    profile: [
      [-0.012, 0.0905, 0.6],
      [0.006, 0.0885],
      [0.016, 0.079],
      [0.018, 0.069],
      [0.004, 0.0605, 0.55],
    ],
  });
  p.turn({
    ...{ cell: 'gem', colour: GLASS, sides: 12, axis },
    profile: [
      [0.003, 0.064, 0.8],
      [0.012, 0.055, 0.95],
      [0.0225, 0.036, 1.05],
      [0.0275, 0.016, 1.12],
      [0.0285, 0.0004, 1.12],
    ],
  });
  for (let i = 0; i < 6; i += 1) {
    const a = ((i * 60 + 30) * Math.PI) / 180;
    p.spike({
      ...{
        o: [Math.sin(a) * 0.0785, Math.cos(a) * 0.0785, 0.156],
        dir: [0, 0, 1],
        r: 0.008,
        h: 0.008,
      },
      ...{ sides: 5, colour: NAIL, cell: 'trim' },
    });
  }
  p.finish({ crease: 34, ao: { strength: 0.5 } });
  quarterBack(p);
  return p;
}
