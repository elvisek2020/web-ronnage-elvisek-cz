// The twelve right-hand weapons of the warden and the shell shield, each after its own icon. Shares of the axis (`a`) and px are those of the paintings.
import { Tree } from '../lib/geo.js';
import { loop, lump } from './rock.js';
import { add, cross, lerp, Piece, rnd, smooth, table, unit } from './geo.js';

const RAD = Math.PI / 180;
/** Direction in the plane of the picture (0 right, 90 up), `out` degrees towards the eye. */
const ray = (deg, out = 0) => [
  Math.cos(deg * RAD) * Math.cos(out * RAD),
  Math.sin(deg * RAD) * Math.cos(out * RAD),
  Math.sin(out * RAD),
];
const range = (a, b, n) => Array.from({ length: n }, (_, i) => a + ((b - a) * i) / (n - 1));

/** Factor of a handle: `slim` where the fist closes (between the two middle shares), `foot` below and `head` above it. */
const fist = (a, [a0, a1, a2, a3], slim, foot, head) =>
  a < (a1 + a2) / 2 ? lerp(foot, slim, smooth(a0, a1, a)) : lerp(slim, head, smooth(a2, a3, a));

/** Below the fist a handle is short: a long butt would cut into the skirts of the sets when the arm swings back. */
const foot = (y) => (a) => (y(a) < 0 ? y(a) * 0.78 : y(a));

/** Level, set of armour it belongs to, item and icon. */
export const LIST = {
  cudgel: { item: 'oak_cudgel', level: 1, set: 'plain', shield: 'buckler' },
  club: { item: 'iron_studded_club', level: 3, set: 'hide', shield: 'hide' },
  tusk: { item: 'boar_tusk_mace', level: 4, set: 'hide', shield: 'hide' },
  maul: { item: 'stoneshell_maul', level: 6, set: 'guild', shield: 'stoneshell' },
  guild: { item: 'guild_mace', level: 6, set: 'guild', shield: 'guild' },
  glade: { item: 'glade_mace', level: 8, set: 'glade', shield: 'glade' },
  axe: { item: 'lakeside_axe', level: 10, set: 'lakeside', shield: 'lakeside' },
  ridge: { item: 'ridge_mace', level: 12, set: 'ridge', shield: 'ridge' },
  sword: { item: 'highland_sword', level: 14, set: 'highland', shield: 'highland' },
  ashen: { item: 'ashen_mace', level: 16, set: 'ashen', shield: 'ashen' },
  hammer: { item: 'beacon_hammer', level: 18, set: 'beacon', shield: 'beacon' },
  ninth: { item: 'ninth_voice_mace', level: 19, set: 'beacon', shield: 'beacon' },
};

export const MAKE = {
  /** Oak cudgel: one knotty branch, moss on both sides, leather in the fist. */
  cudgel(atlas) {
    const p = new Piece(atlas);
    const y = foot(
      table([
        [-0.03, -0.125],
        [0.36, 0.11],
        [1, 0.575],
      ]),
    );
    const px = 0.0021;
    const r = (a, half) => half * fist(a, [0.0, 0.1, 0.36, 0.52], 0.64, 0.9, 1);
    p.lathe({
      cell: 'cudgel',
      px,
      y,
      sides: 8,
      bend: 0.4,
      r,
      at: [-0.025, 0.02, 0.085, 0.13, 0.345, 0.365, 0.45, 0.55, 0.65, 0.74, 0.83, 0.92, 0.96],
      wob: (a, w) => 1 + (a > 0.42 ? 0.13 : 0.05) * rnd(Math.round(a * 50), w),
      top: { y: 0.014, colour: '#80603c', cell: 'endgrain', scale: 6.5 },
      bottom: { y: -0.012, colour: '#7a5532', cell: 'endgrain', scale: 11 },
    });
    // Knots and moss that break the outline; they sit on the bark that is there, not on a guessed width.
    const bark = new Tree(p.soup);
    const depth = (h0, d) => {
      const hit = bark.ray(d[0], h0, d[2], -d[0], 0, -d[2]);
      return hit ? 1 - hit.t : 0.05;
    };
    for (const [a, w, R] of [
      [0.62, 25, 0.016],
      [0.86, 62, 0.02],
      [0.77, 200, 0.02],
      [0.55, 285, 0.014],
      [0.9, 310, 0.016],
    ]) {
      const d = [Math.sin(w * RAD), 0, Math.cos(w * RAD)];
      const k = depth(y(a), d) - 0.004;
      const o = add([0, y(a), 0], d, k);
      p.turn({
        cell: 'endgrain',
        colour: '#8f683c',
        sides: 6,
        axis: { o, v: d, u: [0, 1, 0], w: cross([0, 1, 0], d) },
        profile: [
          [-0.008, R],
          [0.007, R * 0.75],
          [0.0085, 0.0005],
        ],
        from: w,
      });
    }
    for (const [a, w, R] of [
      [0.8, 268, 0.03],
      [0.68, 262, 0.024],
      [0.6, 95, 0.021],
      [0.88, 98, 0.027],
      [0.73, 88, 0.024],
      [0.93, 178, 0.024],
      [0.66, 172, 0.02],
    ]) {
      const d = [Math.sin(w * RAD), 0, Math.cos(w * RAD)];
      const k = depth(y(a), d) - 0.003;
      p.turn({
        cell: 'moss',
        colour: '#6a7034',
        sides: 7,
        rough: 0.28,
        axis: { o: add([0, y(a), 0], d, k), v: d, u: [0, 1.35, 0], w: cross([0, 1, 0], d) },
        profile: [
          [-0.012, R * 1.15, 0.75],
          [0.002, R * 1.1, 0.95],
          [0.0075, R * 0.6, 1.2],
          [0.0085, 0.0005, 1.2],
        ],
        from: w * 3,
      });
    }
    return p.finish({ crease: 50 });
  },
  /** Club with bands of iron and spikes all around. */
  club(atlas) {
    const p = new Piece(atlas);
    const y = foot(
      table([
        [-0.03, -0.125],
        [0.5, 0.2],
        [1, 0.6],
      ]),
    );
    const px = 0.0021;
    const grip = (a) => fist(a, [0.05, 0.11, 0.32, 0.48], 0.72, 0.95, 1);
    p.lathe({
      cell: 'club',
      px,
      y,
      sides: 8,
      r: (a, h) => Math.max(h, 14 * px) * grip(a),
      at: [
        -0.025, 0.028, 0.034, 0.085, 0.092, 0.3, 0.49, 0.5, 0.553, 0.56, 0.665, 0.672, 0.745, 0.752,
        0.97,
      ],
      wob: (a) => ([0.034, 0.085, 0.5, 0.553, 0.672, 0.745].includes(a) ? 1.09 : 1),
      top: { y: 0.008, colour: '#7f5c38', cell: 'endgrain', scale: 6 },
      bottom: { y: -0.008, colour: '#6d4a2b', cell: 'endgrain', scale: 11 },
    });
    const wood = new Tree(p.soup);
    const depth = (h0, d) => {
      const l = Math.hypot(d[0], d[2]);
      const hit = wood.ray(d[0] / l, h0, d[2] / l, -d[0] / l, 0, -d[2] / l);
      return hit ? (1 - hit.t) / l : 0.05;
    };
    for (const [a, turn, h] of [
      [0.62, 0, 0.055],
      [0.805, 0, 0.06],
      [0.9, 45, 0.062],
      [0.708, 45, 0.05],
    ])
      for (let i = 0; i < 4; i += 1) {
        const w = i * 90 + turn + 12 * rnd(a, i);
        const d = [Math.sin(w * RAD), 0.12 + 0.1 * rnd(i, a), Math.cos(w * RAD)];
        p.spike({
          o: add([0, y(a), 0], [d[0], 0, d[2]], depth(y(a), d) - 0.004),
          dir: d,
          r: 0.0135,
          h: h * 0.93,
          sides: 5,
          colour: '#5f656c',
          turn: i * 0.3,
        });
      }
    p.spike({
      o: [0.012, y(0.975), 0.004],
      dir: [0.1, 1, 0],
      r: 0.016,
      h: 0.06,
      sides: 5,
      colour: '#6a7077',
    });
    return p.finish({ crease: 40 });
  },
  /** Boar tusks tied around a ball of field stones. */
  tusk(atlas) {
    const p = new Piece(atlas);
    const y = foot(
      table([
        [-0.04, -0.13],
        [0.55, 0.255],
        [1, 0.545],
      ]),
    );
    const px = 0.00195;
    p.lathe({
      cell: 'tusk_grip',
      px,
      y,
      sides: 8,
      at: [-0.032, 0.015, 0.05, 0.056, 0.098, 0.105, 0.3, 0.5, 0.508, 0.558, 0.572],
      r: (a, h) => h * fist(a, [0.03, 0.11, 0.3, 0.42], 0.8, 0.95, 1.08),
      bottom: { y: -0.004 },
    });
    const core = [
      [0.575, 14],
      [0.63, 28],
      [0.72, 37],
      [0.82, 35],
      [0.9, 21],
      [0.915, 12],
    ];
    p.turn({
      cell: 'rock',
      colour: '#6b655f',
      sides: 9,
      repeat: 2,
      profile: core.map(([a, r], i) => [y(a), r * px * (1 + 0.05 * rnd(i, 3)), i % 2 ? 1 : 0.85]),
      crease: true,
    });
    p.lathe({
      cell: 'tusk_top',
      px,
      y: (a) => y(a) + 0.002,
      sides: 6,
      at: [0.907, 0.93, 0.95, 0.965, 0.985],
      r: (a, h) => h * 0.95,
      top: { y: 0.008 },
    });
    // Three long tusks and three short ones between them.
    for (let i = 0; i < 6; i += 1) {
      const long = i % 2 === 1;
      const w = i * 60 + 5 * rnd(i, 7);
      const d = [Math.sin(w * RAD), 0, Math.cos(w * RAD)];
      const rows = long
        ? [
            [0.6, 26, 9],
            [0.65, 45, 13.5],
            [0.72, 57, 14.5],
            [0.8, 61, 13],
            [0.88, 58, 9.5],
            [0.95, 50, 5],
            [1.0, 42, 0.6],
          ]
        : [
            [0.605, 26, 9],
            [0.65, 40, 12.5],
            [0.71, 49, 13],
            [0.78, 51, 11],
            [0.84, 47, 7],
            [0.89, 39, 0.6],
          ];
      p.tube({
        cell: 'tusk',
        strip: true,
        sides: 6,
        flat: 0.86,
        path: rows.map(([a, r, q], j) => ({
          p: add([0, y(a), 0], d, r * px),
          r: q * px,
          tone: j === 0 ? 0.75 : 1,
        })),
        out: () => d,
      });
    }
    // Leather around the roots, over every tusk.
    const belt = (a, base, wide, tint) =>
      p.strap({
        wide,
        thick: 0.005,
        colour: '#7d4322',
        tint,
        closed: true,
        path: Array.from({ length: 18 }, (_, i) => {
          const w = i * 20;
          const over = Math.cos(((w % 60) / 60) * 2 * Math.PI) * 0.5 + 0.5;
          const d = [Math.sin(w * RAD), 0, Math.cos(w * RAD)];
          return {
            p: add([0, y(a) + 0.004 * Math.sin(w * 3 * RAD), 0], d, (base + 11 * over) * px),
            n: d,
          };
        }),
      });
    belt(0.662, 47, 0.017, 1);
    belt(0.617, 34, 0.014, 0.85);
    return p.finish({ crease: 48 });
  },
  /** A lump of stoneshell in iron straps. */
  maul(atlas) {
    const p = new Piece(atlas);
    const y = foot(
      table([
        [-0.03, -0.13],
        [0.63, 0.32],
        [1, 0.565],
      ]),
    );
    const px = 0.0019;
    // Two broken lumps, the grey-green one and the blue one with the sheen of the shell shield, and a notch between them.
    const C = [0, y(0.81), 0];
    const G = { cell: 'maul_green', s: [0.04, 0.96], t: [0.04, 0.96], size: 0.1, tall: 2 };
    const B = [
      { cell: 'maul_blue', s: [0.06, 0.96], t: [0.04, 0.94], size: 0.11, tall: 1.6, shade: 1.05 },
      { cell: 'maul_deep', s: [0.05, 0.95], t: [0.05, 0.95], size: 0.11, tall: 1.5, shade: 1.12 },
    ];
    lump(p, {
      c: add(C, [-0.075, -0.004, 0]),
      r: [0.077, 0.093, 0.086],
      count: 13,
      seed: 2.3,
      chips: [
        { n: [-1, 1, 0.5], k: 0.78 },
        { n: [-0.9, -1, -0.3], k: 0.8 },
      ],
      skin: () => G,
    });
    lump(p, {
      c: add(C, [0.062, 0.008, 0]),
      r: [0.098, 0.105, 0.092],
      count: 15,
      seed: 5.1,
      chips: [
        { n: [1, 1, 0.35], k: 0.8 },
        { n: [1, -0.6, 0.8], k: 0.82 },
        { n: [0.5, 1, -0.9], k: 0.84 },
      ],
      skin: (n, i) => B[i % 2],
    });
    // Two taut straps that meet at the stud in front and cross on the end.
    const wide = { wide: 0.028, thick: 0.0055, colour: '#9a8560', closed: true, sink: 0.018 };
    const low = [0.0, -0.8, 0.6];
    const A = loop(p, {
      c: add(C, [-0.022, 0, 0]),
      e1: low,
      e2: [-0.12, 0.6, 0.8],
      steps: 16,
      lift: 0.0005,
    });
    const D = loop(p, {
      c: add(C, [0.0, 0, 0]),
      e1: low,
      e2: [1, 0.42, 0.3],
      steps: 20,
      lift: 0.002,
    });
    p.strap({ ...wide, path: A });
    p.strap({ ...wide, path: D, tint: 0.92 });
    p.lathe({
      cell: 'maul_grip',
      px,
      y,
      sides: 8,
      at: [
        -0.015, 0.03, 0.06, 0.14, 0.33, 0.342, 0.375, 0.39, 0.41, 0.445, 0.485, 0.525, 0.54, 0.575,
        0.6, 0.638,
      ],
      r: (a, h) => h * fist(a, [0.05, 0.12, 0.31, 0.4], 0.84, 1, 1.15),
      bottom: { y: -0.008 },
    });
    // Iron socket between the handle and the rock.
    p.lathe({
      cell: 'maul_grip',
      px,
      y: table([
        [0.602, y(0.632)],
        [0.61, y(0.65)],
        [0.636, y(0.735)],
      ]),
      sides: 8,
      at: [0.602, 0.61, 0.636],
      r: (_, h, j) => [0.036, 0.046, 0.05][j],
      top: null,
      bottom: null,
    });
    for (const sign of [1, -1]) {
      const [hit] = p.drape([[-0.012, y(0.69)]], { sign, lift: 0.001 });
      if (hit)
        p.turn({
          cell: 'trim',
          colour: '#8a8c8c',
          sides: 6,
          axis: { o: hit.p, v: [0, 0, sign], u: [0, 1, 0], w: cross([0, 1, 0], [0, 0, sign]) },
          profile: [
            [-0.004, 0.019],
            [0.006, 0.017],
            [0.012, 0.009, 1.2],
            [0.0125, 0.0005, 1.2],
          ],
        });
    }
    return p.finish({ crease: 12, ao: { strength: 0.55 } });
  },
  /** Mace of the guild: a studded steel ball, the cog with the leaf on both sides. */
  guild(atlas) {
    const p = new Piece(atlas);
    const y = foot(
      table([
        [-0.035, -0.125],
        [0.58, 0.245],
        [1, 0.525],
      ]),
    );
    const px = 0.00158;
    p.lathe({
      cell: 'guild_grip',
      px,
      y,
      sides: 10,
      at: [-0.012, 0.012, 0.035, 0.04, 0.076, 0.082, 0.138, 0.146, 0.35, 0.49, 0.56, 0.575, 0.695],
      r: (a, h) => h * fist(a, [0.09, 0.15, 0.4, 0.5], 0.72, 0.86, 1.1),
      bottom: { y: -0.006 },
    });
    const [c, R] = [0.828, 61];
    const C = [0, y(c), 0];
    p.lathe({
      cell: 'guild',
      px,
      y,
      sides: 16,
      at: range(0.69, 0.93, 8),
      r: (a) => Math.sqrt(Math.max(R ** 2 - ((a - c) * 407) ** 2, 100)) * px,
      top: null,
    });
    p.turn({
      cell: 'steel',
      colour: '#77787a',
      sides: 16,
      repeat: 2,
      profile: [0.93, 0.955, 0.972, 0.9775].map((a) => [
        y(a),
        Math.sqrt(Math.max(R ** 2 - ((a - c) * 407) ** 2, 0)) * px,
      ]),
    });
    const list = [
      [105, 0],
      [57, 0],
      [2, 0],
      [-38, 0],
      [190, 0],
      [152, 0],
      [222, 0],
      ...[1, -1].flatMap((s) => [
        [38, s * 48],
        [142, s * 48],
        [205, s * 46],
        [-25, s * 46],
        [90, s * 62],
      ]),
    ];
    for (const [deg, out] of list) {
      const d = ray(deg, out);
      p.spike({
        o: add(C, d, R * px * 0.965),
        dir: d,
        r: 0.0155,
        h: 0.044,
        sides: 5,
        colour: '#8a9096',
        collar: [0.021, 0.006],
        tint: 0.95,
      });
    }
    return p.finish({ crease: 40 });
  },
  /** Mace of the glade: a bud of stone in brass petals on a grown handle. */
  glade(atlas) {
    const p = new Piece(atlas);
    const y = foot(
      table([
        [-0.03, -0.13],
        [0.6, 0.265],
        [1, 0.52],
      ]),
    );
    const px = 0.0019;
    p.lathe({
      cell: 'glade_grip',
      px,
      y,
      sides: 8,
      at: [
        -0.028, 0.0, 0.015, 0.032, 0.04, 0.09, 0.1, 0.3, 0.48, 0.565, 0.572, 0.6, 0.62, 0.64, 0.665,
        0.69,
      ],
      r: (a, h) => h * fist(a, [0.06, 0.12, 0.31, 0.42], 0.82, 0.92, 1.1),
      bottom: { y: -0.006 },
    });
    // The bough that winds around the handle.
    p.tube({
      cell: 'leather',
      colour: '#7b5230',
      sides: 5,
      path: range(0, 1, 13).map((t) => {
        const a = lerp(0.42, 0.57, t);
        const w = 150 - t * 400;
        return {
          p: [Math.sin(w * RAD) * 0.026, y(a), Math.cos(w * RAD) * 0.026],
          r: 0.0075 * Math.sin(Math.PI * lerp(0.12, 0.9, t)) + 0.001,
        };
      }),
      out: (_, q) => unit([q[0], 0, q[2]]),
    });
    const C = 0.83;
    p.turn({
      cell: 'rock',
      colour: '#6f6c5c',
      sides: 10,
      repeat: 2,
      profile: range(-1, 0.98, 7).map((t) => [
        y(C) + t * 0.083,
        Math.sqrt(1 - t * t) * 0.082 + 0.002,
      ]),
    });
    for (let i = 0; i < 6; i += 1) {
      const w = i * 60;
      const d = [Math.sin(w * RAD), 0, Math.cos(w * RAD)];
      const hug = i % 2 === 0;
      const rows = hug
        ? [
            [0.695, 11, 7],
            [0.73, 27, 15],
            [0.78, 40, 21],
            [0.84, 46, 22.5],
            [0.9, 41, 19],
            [0.965, 25, 11],
            [1.035, 4, 1],
          ]
        : [
            [0.695, 11, 6],
            [0.72, 30, 13],
            [0.76, 49, 17],
            [0.815, 60, 16],
            [0.87, 62, 11.5],
            [0.925, 70, 1],
          ];
      p.tube({
        cell: 'glade_petal',
        strip: true,
        sides: 6,
        tip: false,
        path: rows.map(([a, r, q]) => ({
          p: add([0, y(a), 0], d, r * px),
          r: q * px,
          f: Math.min(0.24, 0.9),
        })),
        out: () => d,
      });
    }
    for (const [a, w, s, up] of [
      [0.42, 95, 1, 1.1],
      [0.37, 268, 1, 0.9],
      [0.44, 262, 0.95, 1.5],
      [0.47, 8, 0.85, 1.6],
      [0.39, 184, 0.9, 1.2],
    ]) {
      const d = [Math.sin(w * RAD), 0, Math.cos(w * RAD)];
      p.leaf({
        o: add([0, y(a), 0], d, 0.021),
        dir: add(d, [0, 1, 0], up),
        up: add([d[2], 0, -d[0]], d, 0.35),
        len: 0.072 * s,
        wide: 0.036 * s,
        colour: '#7aa636',
        curl: 0.12,
      });
    }
    return p.finish({ crease: 44 });
  },
  /** Axe of the lakeside: the blade is a breaking wave. */
  axe(atlas) {
    const p = new Piece(atlas);
    const y = foot(
      table([
        [-0.03, -0.15],
        [1, 0.625],
      ]),
    );
    const px = 0.00178;
    const thin = (a) => fist(a, [0.05, 0.13, 0.31, 0.42], 0.72, 0.84, 0.9);
    p.lathe({
      cell: 'axe_grip',
      px,
      y,
      sides: 8,
      bend: 0.3,
      at: [
        -0.018, 0.02, 0.09, 0.16, 0.168, 0.26, 0.36, 0.462, 0.47, 0.6, 0.625, 0.68, 0.715, 0.735,
        0.79,
      ],
      r: (a, h) => h * thin(a) * ([0.168, 0.26, 0.36, 0.462].includes(a) ? 1.1 : 1),
      bottom: { y: -0.008, colour: '#6d5638', cell: 'endgrain', scale: 11 },
    });
    p.lathe({
      cell: 'axe_peg',
      px,
      y,
      sides: 8,
      at: [0.94, 0.995],
      r: (_, h) => h * 0.92,
      top: { y: 0.004, colour: '#8a6a45', cell: 'endgrain', scale: 10 },
    });
    // Columns of the head: [px, low, high].
    const cols = [
      [-104, 0.725, 0.835],
      [-97, 0.645, 0.885],
      [-86, 0.575, 0.92],
      [-74, 0.525, 0.95],
      [-64, 0.492, 0.962],
      [-56, 0.475, 0.935],
      [-46, 0.6, 0.91],
      [-40, 0.65, 0.905],
      [-24, 0.722, 0.915],
      [0, 0.745, 0.925],
      [24, 0.752, 0.945],
      [44, 0.772, 0.95],
      [62, 0.8, 0.965],
      [78, 0.79, 0.973],
      [92, 0.772, 0.968],
      [104, 0.785, 0.945],
      [111, 0.85, 0.905],
    ];
    const span = (b) => {
      const c = cols.find((q) => q[0] === b);
      return [c[1], c[2]];
    };
    const edge = table([
      [-104, 0.0012],
      [-80, 0.006],
      [-60, 0.0105],
      [-40, 0.017],
      [-24, 0.027],
      [0, 0.034],
      [24, 0.032],
      [44, 0.024],
      [78, 0.017],
      [104, 0.011],
      [111, 0.006],
    ]);
    p.blade({
      cell: 'axe',
      xs: cols.map((c) => c[0]),
      span,
      rows: [0, 0.14, 0.5, 0.86, 1],
      X: (b) => b * px * 0.86,
      y,
      back: 0.7,
      z: (b, v) => edge(b) * (v === 0 || v === 1 ? 0.3 : v === 0.5 ? 1 : 0.86),
    });
    // Foam that stands out of the head: the crest and the curl in front of the blade.
    const foam = (list, r, tone = 1) =>
      p.tube({
        cell: 'axe',
        sides: 5,
        shade: tone,
        path: list.map(([b, a, k]) => ({ p: [b * px * 0.86, y(a), 0], r: r * k })),
        out: () => [0, 0, 1],
        flat: 1.9,
        uvOf: (q) =>
          atlas.plane(
            'axe',
            0.45 + ((q[1] - y(0.45)) / (y(1) - y(0.45))) * 0.55 - 0.012,
            q[0] / px / 0.86,
          ),
      });
    foam(
      [
        [-30, 0.915, 0.4],
        [0, 0.918, 0.9],
        [30, 0.94, 1],
        [58, 0.95, 1.2],
        [82, 0.945, 1.5],
        [100, 0.9, 1.4],
        [103, 0.85, 1.05],
        [92, 0.8, 0.7],
        [84, 0.775, 0.1],
      ],
      0.0145,
    );
    foam(
      [
        [-62, 0.66, 0.35],
        [-66, 0.72, 0.8],
        [-55, 0.765, 1.1],
        [-40, 0.77, 1.1],
        [-33, 0.745, 0.8],
        [-38, 0.728, 0.1],
      ],
      0.0105,
    );
    // Cord and pearl.
    p.tube({
      cell: 'rope',
      colour: '#a5804a',
      sides: 4,
      tip: false,
      path: [
        [-0.024, y(0.165), 0.006],
        [-0.04, y(0.13), 0.012],
        [-0.045, y(0.095), 0.012],
      ].map((q) => ({ p: q, r: 0.0042 })),
      out: () => [0, 0, 1],
    });
    p.turn({
      cell: 'pearl',
      colour: '#dfe3e2',
      sides: 7,
      x: -0.046,
      z: 0.012,
      profile: range(-1, 1, 5).map((t) => [
        y(0.078) + t * 0.0145,
        Math.sqrt(1.0001 - t * t) * 0.0145,
      ]),
    });
    return p.finish({ crease: 42 });
  },
  /** Mace of the ridge: slate in a crown of steel peaks, a cut crystal of rock on both sides. */
  ridge(atlas) {
    const p = new Piece(atlas);
    const y = foot(
      table([
        [-0.05, -0.135],
        [0.6, 0.285],
        [1, 0.565],
      ]),
    );
    const px = 0.0019;
    const C = [0, y(0.8), 0];
    const ky = (y(0.9) - y(0.7)) / 0.2 / 340 / px;
    p.lathe({
      cell: 'ridge_grip',
      px,
      y,
      sides: 8,
      at: [
        -0.038, 0.03, 0.068, 0.075, 0.085, 0.2, 0.24, 0.247, 0.322, 0.33, 0.5, 0.507, 0.555, 0.565,
        0.598, 0.628,
      ],
      r: (a, h) => h * fist(a, [0.06, 0.12, 0.31, 0.42], 0.86, 1, 1.12),
      bottom: { y: -0.004 },
    });
    const spot = (x, yy) => [x / px, 0.8 + (yy - C[1]) / ky / 340 / px];
    const flat = (q) => {
      const [b, a] = spot(q[0], q[1]);
      return atlas.plane('ridge_head', a, b);
    };
    // Ball of slate.
    p.turn({
      cell: 'rock',
      colour: '#41557f',
      sides: 10,
      repeat: 2,
      profile: range(-1, 1, 7).map((t) => [C[1] + t * 0.076, Math.sqrt(1.0001 - t * t) * 0.076]),
    });
    // Ring: outer band and two bevelled faces that carry the painting.
    const N = 16;
    const ring = (R, z) =>
      Array.from({ length: N }, (_, i) => {
        const w = (i / N) * 2 * Math.PI;
        const q = [Math.cos(w) * R, C[1] + Math.sin(w) * R * ky, z];
        return { p: q, uv: flat(q) };
      });
    const steel = p.zone('#7f868d');
    for (const s of [1, -1]) {
      p.grid(
        [
          ring(0.105, s * 0.02),
          ring(0.094, s * 0.034),
          ring(0.07, s * 0.036),
          ring(0.066, s * 0.02),
        ],
        'paint',
        p.group(),
        { loop: true, flip: s < 0 },
      );
    }
    const band = [ring(0.105, -0.02), ring(0.105, 0.02)].map((r, j) =>
      r.map((v, i) => ({ ...v, uv: atlas.at('steel', 0.1 + 0.05 * i, 0.2 + j * 0.2) })),
    );
    p.grid(band, steel, p.group(), { loop: true, flip: false });
    for (const [deg, h, r] of [
      [93, 0.058, 0.03],
      [63, 0.034, 0.022],
      [30, 0.044, 0.026],
      [-15, 0.04, 0.026],
      [-46, 0.044, 0.026],
      [234, 0.046, 0.026],
      [180, 0.044, 0.027],
      [147, 0.034, 0.023],
    ]) {
      const d = ray(deg);
      p.spike({
        o: add(C, [d[0], d[1] * ky, 0], 0.1),
        dir: d,
        r,
        h,
        sides: 4,
        turn: 0,
        colour: '#a9b2bb',
        up: [0, 0, 1],
        tint: 1.02,
      });
    }
    // The crystal: eight facets, painted.
    for (const s of [1, -1]) {
      const rim = [
        [0, 0.073],
        [0.024, 0.045],
        [0.041, 0],
        [0.026, -0.045],
        [0, -0.076],
        [-0.026, -0.045],
        [-0.042, 0],
        [-0.024, 0.045],
      ].reverse();
      const tip = { p: [-0.002, C[1] + 0.004, s * 0.112], uv: flat([-0.002, C[1] + 0.004]) };
      rim.forEach((q, i) => {
        const n = rim[(i + 1) % rim.length];
        const v = ([a, b]) => ({
          p: [a, C[1] + b, s * (Math.sqrt(Math.max(0.0775 ** 2 - a * a - b * b, 0.0004)) + 0.004)],
          uv: flat([a * 0.96, C[1] + b * 0.96]),
          shade: 0.8 + 0.4 * (i % 2),
        });
        const list = [v(q), v(n), { ...tip, shade: 0.9 + 0.35 * (i % 2) }];
        if (s < 0) list.reverse();
        p.tri(...list, 'paint', p.group());
      });
    }
    return p.finish({ crease: 34 });
  },
  /** Sword of the highland: broad blade with a ridge, horn pommel. */
  sword(atlas) {
    const p = new Piece(atlas);
    const y = foot(
      table([
        [-0.02, -0.14],
        [0.31, 0.105],
        [1, 0.79],
      ]),
    );
    const px = 0.00176;
    const at = [0.37, 0.5, 0.65, 0.8, 0.885, 0.93, 0.965];
    // The blade: an edge, a flat and a ridge on each side.
    const half = (a) =>
      (a > 0.88 ? lerp(24.5, 3, (a - 0.88) / 0.1) : lerp(29, 25, (a - 0.37) / 0.51)) * px;
    const zone = p.zone();
    for (const s of [1, -1]) {
      const rows = at.map((a) =>
        [-1, -0.8, 0.02, 0.8, 1].map((q) => ({
          p: [
            q * half(a),
            y(a),
            s *
              (Math.abs(q) === 1 ? 0.0005 : Math.abs(q) > 0.5 ? 0.0055 : 0.0115) *
              lerp(1, 0.55, (a - 0.37) / 0.6),
          ],
          uv: atlas.along('sword', a, 0.5 + 0.5 * q),
          shade: s < 0 ? 0.95 : 1,
        })),
      );
      for (let k = 0; k < 4; k += 1)
        p.grid(
          rows.map((r) => [r[k], r[k + 1]]),
          zone,
          p.group(),
          { flip: s < 0 },
        );
      const tip = { p: [0, y(1.003), 0], uv: atlas.along('sword', 0.985, 0.5) };
      const last = rows[rows.length - 1];
      for (let k = 0; k < 4; k += 1)
        p.tri(last[s > 0 ? k : k + 1], last[s > 0 ? k + 1 : k], tip, zone, p.group());
    }
    // Guard: a bar of bone and steel with flared ends.
    const cols = [
      [-79, 0.29, 0.348],
      [-72, 0.292, 0.36],
      [-62, 0.308, 0.354],
      [-52, 0.316, 0.35],
      [-26, 0.316, 0.352],
      [0, 0.314, 0.356],
      [26, 0.316, 0.352],
      [54, 0.316, 0.35],
      [66, 0.31, 0.354],
      [76, 0.296, 0.362],
      [82, 0.292, 0.35],
    ];
    p.blade({
      cell: 'sword_guard',
      xs: cols.map((c) => c[0]),
      span: (b) => cols.find((c) => c[0] === b).slice(1),
      rows: [0, 0.5, 1],
      X: (b) => b * px * 0.8,
      y: (a) => lerp(y(0.3), y(0.352), (a - 0.3) / 0.052) + (a - 0.332) * 0.35,
      z: (b, v) => (Math.abs(b) > 60 ? 0.017 : 0.0145) * (v === 0.5 ? 1.25 : 0.85),
      rim: '#8b7a5e',
      rimCell: 'trim',
    });
    p.lathe({
      cell: 'sword_grip',
      px,
      y,
      sides: 8,
      at: [0.108, 0.13, 0.138, 0.22, 0.29, 0.3],
      r: (a, h) => h * (a < 0.133 ? 0.86 : 0.8),
      deep: 0.82,
    });
    // Pommel: the curled end of a horn.
    const pom = [
      [-30, 0.01, 0.028],
      [-24, 0.004, 0.03],
      [-14, -0.008, 0.044],
      [-4, -0.012, 0.075],
      [8, -0.012, 0.1],
      [20, -0.007, 0.105],
      [30, 0.01, 0.092],
      [36, 0.03, 0.068],
    ];
    p.blade({
      cell: 'sword_pommel',
      xs: pom.map((c) => c[0]),
      span: (b) => pom.find((c) => c[0] === b).slice(1),
      rows: [0, 0.25, 0.75, 1],
      X: (b) => (b - 7) * px * 0.9,
      y: (a) => y(0.108) + (a - 0.108) * 0.72,
      z: (b, v) =>
        Math.max(0.022 * Math.sin(Math.PI * Math.min((b + 34) / 74, 0.72)), 0.003) *
        (v === 0 || v === 1 ? 0.45 : 1),
    });
    return p.finish({ crease: 30 });
  },
  /** Ashen mace: burning rock in black spikes. */
  ashen(atlas) {
    const p = new Piece(atlas);
    const y = foot(
      table([
        [-0.04, -0.135],
        [0.62, 0.3],
        [1, 0.57],
      ]),
    );
    const px = 0.00195;
    p.lathe({
      cell: 'ashen_grip',
      px,
      y,
      sides: 8,
      at: [
        -0.033, 0.045, 0.075, 0.085, 0.2, 0.36, 0.45, 0.457, 0.505, 0.512, 0.59, 0.602, 0.655,
        0.662,
      ],
      r: (a, h) => h * fist(a, [0.06, 0.12, 0.31, 0.42], 0.8, 1, 1.15),
      bottom: { y: -0.006 },
    });
    const C = [0, y(0.81), 0];
    const R = 0.102;
    // The burning ball: slabs of black rock that stand on fire, so the seams glow from every side.
    lump(p, {
      c: C,
      r: [R, R, R],
      count: 13,
      seed: 3.4,
      spread: 0.05,
      loose: 0.34,
      skin: () => ({
        cell: 'slab',
        s: [0.04, 0.96],
        t: [0.04, 0.96],
        size: 0.1,
        tall: 1.2,
        shade: 1.1,
      }),
      seam: { hot: '#ff9428', warm: '#ff5a10', deep: '#b81e04', wide: 0.0105, high: 0.007 },
    });
    p.turn({
      cell: 'rock',
      colour: '#57525a',
      sides: 8,
      profile: [
        [y(0.655), 0.034],
        [C[1] - 0.088, 0.047],
        [C[1] - 0.08, 0.044],
      ],
    });
    // Short thorns: a crown around the rim, two small ones on each cheek; half of the ball stays free.
    const list = [
      [118, 0, 1],
      [66, 0, 1.05],
      [24, 0, 1],
      [-18, 0, 1.05],
      [-52, 0, 0.8],
      [232, 0, 0.8],
      [198, 0, 1.05],
      [158, 0, 1],
      ...[1, -1].flatMap((s) => [
        [52, s * 44, 0.72],
        [205, s * 42, 0.72],
      ]),
    ];
    list.forEach(([deg, out, k], i) => {
      const d = ray(deg, out);
      const o = add(C, d, R * 0.97);
      p.spike({
        o,
        dir: d,
        r: 0.027 * k,
        h: 0.052 * k,
        sides: 4,
        turn: 0.5 * (i % 2) + 0.12 * i,
        colour: '#7d7780',
        cell: 'rock',
        tint: 1.05,
      });
      if (k > 0.75)
        p.spike({
          o: add(o, d, -0.004),
          dir: d,
          r: 0.034 * k,
          h: 0.017,
          sides: 4,
          turn: 0.5 * (i % 2) + 0.12 * i,
          colour: '#ff5a12',
          cell: 'gem',
        });
    });
    // A ring of fire on the handle.
    p.turn({
      cell: 'gem',
      colour: '#ff6414',
      sides: 8,
      profile: [
        [y(0.55), 0.03, 0.3],
        [y(0.556), 0.037, 0.5],
        [y(0.563), 0.038, 1],
        [y(0.57), 0.037, 0.5],
        [y(0.576), 0.03, 0.3],
      ],
    });
    return p.finish({ crease: 24, ao: { strength: 0.45 } });
  },
  /** Hammer of the beacon: eight-sided, blue enamel, gold bands, the flame on both cheeks. */
  hammer(atlas) {
    const p = new Piece(atlas);
    const y = foot(
      table([
        [-0.05, -0.15],
        [0.62, 0.32],
        [0.735, 0.405],
      ]),
    );
    const px = 0.00195;
    p.lathe({
      cell: 'hammer_grip',
      px,
      y,
      sides: 8,
      bend: 0,
      at: [
        -0.043, 0.035, 0.07, 0.078, 0.118, 0.125, 0.3, 0.43, 0.437, 0.47, 0.476, 0.56, 0.566, 0.59,
        0.6, 0.63, 0.65, 0.69, 0.728,
      ],
      r: (a, h) => h * fist(a, [0.09, 0.15, 0.4, 0.46], 0.78, 0.82, 1.02),
      bottom: { y: -0.004 },
    });
    const cy = y(0.735) + 0.068;
    const [blue, deep] = ['#33508c', '#273e72'];
    /** Eight-sided ring at x: half height, half depth, `k` = share of a side that is not cut. */
    const ring = (x, h, d, k = 0.42) =>
      [
        [1, k],
        [k, 1],
        [-k, 1],
        [-1, k],
        [-1, -k],
        [-k, -1],
        [k, -1],
        [1, -k],
      ].map(([u, v]) => [x, cy + u * h, v * d]);
    /** Facets between rings; every facet carries the whole cell, so its bare edges lie on the edges of the hammer. */
    const part = (rows, colour, cell, { skip = [], shade = 1 } = {}) => {
      const zone = p.zone(colour);
      const len = rows.slice(1).map((r, j) => Math.hypot(r[0] - rows[j][0], r[1] - rows[j][1]));
      const sum = len.reduce((q, x) => q + x, 0);
      let t = 0;
      rows.slice(1).forEach((row, j) => {
        const [A, B] = [ring(...rows[j]), ring(...row)];
        const [t0, t1] = [t / sum, (t += len[j]) / sum];
        for (let i = 0; i < 8; i += 1) {
          if (skip.includes(i)) continue;
          const k = (i + 1) % 8;
          const flip = i % 2;
          const v = (q, s, w) => ({
            p: q,
            uv:
              cell === 'hammer_gold'
                ? atlas.at(cell, 0.06 + 0.8 * s, 0.03 + 0.94 * w)
                : atlas.at(cell, flip ? 1 - s : s, i % 4 > 1 ? 1 - w : w),
            shade: shade * [1.12, 1, 0.94, 0.86, 0.82, 0.88, 0.96, 1.06][i],
          });
          p.quad(v(A[k], 1, t0), v(B[k], 1, t1), v(B[i], 0, t1), v(A[i], 0, t0), zone, p.group());
        }
      });
    };
    const [BH, BD] = [0.086, 0.078];
    // The barrel; its two cheeks (1 and 5) carry the painted flame.
    part(
      [
        [-0.056, BH, BD, 0.58],
        [0.056, BH, BD, 0.58],
      ],
      blue,
      'enamel',
      { skip: [1, 5] },
    );
    for (const s of [1, -1]) {
      const xs = [-0.056, 0, 0.056];
      const hh = BH * 0.58;
      const rows = [-1, 0, 1].map((v) =>
        xs.map((x) => ({
          p: [x, cy + v * hh, s * (BD + (x === 0 && v === 0 ? 0.003 : 0))],
          uv: atlas.at('hammer_panel', 0.5 + (x / 0.112) * 0.96, 0.5 + v * 0.48),
          shade: 1.12,
        })),
      );
      p.grid(rows, 'paint', p.group(), { flip: s < 0 });
      // Gold corners with a rivet, as on the icon.
      for (const [u, v] of [
        [1, 1],
        [-1, 1],
        [-1, -1],
        [1, -1],
      ]) {
        const q = [
          [u * 0.056, v * hh],
          [u * 0.03, v * hh],
          [u * 0.056, v * (hh - 0.026)],
        ].map(([x, w]) => [x, cy + w]);
        if (u * v * s > 0) q.reverse();
        const g = 'paint';
        const up = q.map(([x, w]) => ({
          p: [x, w, s * (BD + 0.0045)],
          uv: atlas.at('hammer_gold', 0.4 + x * 4, 0.5 + (w - cy) * 4),
          shade: 1.08,
        }));
        const down = q.map(([x, w]) => ({
          p: [x, w, s * (BD - 0.004)],
          uv: atlas.at('hammer_gold', 0.5 + x * 3, 0.4),
          shade: 0.7,
        }));
        // Counter-clockwise as seen from outside.
        up.reverse();
        down.reverse();
        p.tri(...up, g, p.group());
        up.forEach((_, i) => {
          const k = (i + 1) % 3;
          p.quad(down[i], down[k], up[k], up[i], g, p.group());
        });
        p.spike({
          o: [u * 0.048, cy + v * (hh - 0.008), s * (BD + 0.003)],
          dir: [0, 0, s],
          r: 0.0052,
          h: 0.005,
          sides: 5,
          colour: '#e0b04a',
          cell: 'trim',
        });
      }
    }
    for (const s of [-1, 1]) {
      const X = (rows) => (s > 0 ? rows : rows.map(([x, ...r]) => [-x, ...r]).reverse());
      // Ring, neck, flare, the heavy band and the pointed face.
      part(
        X([
          [0.0535, BH * 0.98, BD * 0.98, 0.56],
          [0.0545, BH + 0.007, BD + 0.007, 0.56],
          [0.065, BH + 0.006, BD + 0.006, 0.54],
          [0.0655, 0.068, 0.062, 0.46],
        ]),
        null,
        'hammer_gold',
        { shade: 1.06 },
      );
      part(
        X([
          [0.065, 0.068, 0.062, 0.46],
          [0.078, 0.068, 0.062, 0.44],
          [0.102, 0.094, 0.087, 0.42],
        ]),
        deep,
        'enamel',
        { shade: 1.15 },
      );
      part(
        X([
          [0.1015, 0.092, 0.085],
          [0.102, 0.105, 0.098],
          [0.139, 0.105, 0.098],
          [0.146, 0.094, 0.087],
        ]),
        null,
        'hammer_gold',
        { shade: 1.06 },
      );
      part(
        X([
          [0.145, 0.094, 0.087],
          [0.151, 0.07, 0.064],
        ]),
        deep,
        'enamel',
        { shade: 1.1 },
      );
      const face = ring(s * 0.151, 0.07, 0.064);
      const [z, g] = [p.zone(deep), 'paint'];
      face.forEach((q, i) => {
        const n = face[(i + 1) % 8];
        const inner = (w) => [s * 0.152, cy + (w[1] - cy) * 0.64, w[2] * 0.64];
        const v = (w, a, t) => ({ p: w, uv: atlas.at('enamel', a, t), shade: 1 });
        const list = [v(q, 0, 0.7), v(n, 1, 0.7), v(inner(n), 0.8, 0.45), v(inner(q), 0.2, 0.45)];
        const star = [inner(q), inner(n), [s * 0.17, cy, 0]].map((w, k) => ({
          p: w,
          uv: atlas.at('hammer_gold', k === 2 ? 0.42 : 0.3, k === 2 ? 0.6 : 0.3),
          shade: 0.92 + 0.22 * (i % 2),
        }));
        if (s < 0) {
          list.reverse();
          star.reverse();
        }
        p.quad(...list, z, p.group());
        p.tri(...star, g, p.group());
      });
    }
    p.turn({
      cell: 'hammer_gold',
      shade: 0.85,
      sides: 8,
      crease: true,
      profile: [
        [cy - BH - 0.014, 0.036],
        [cy - BH - 0.006, 0.05],
        [cy - BH + 0.004, 0.05],
      ],
    });
    p.turn({
      cell: 'hammer_gold',
      shade: 1.05,
      sides: 6,
      crease: true,
      profile: [
        [cy + 0.08, 0.034],
        [cy + 0.1, 0.036],
        [cy + 0.115, 0.001],
      ],
    });
    return p.finish({ crease: 28 });
  },
  /** Hammer of the ninth voice: a bell of stone, golden light in its cracks. */
  ninth(atlas) {
    const p = new Piece(atlas);
    const y = foot(
      table([
        [-0.04, -0.15],
        [0.545, 0.262],
        [0.575, 0.268],
        [1.02, 0.55],
      ]),
    );
    const px = 0.00195;
    p.lathe({
      cell: 'ninth_grip',
      px,
      y,
      sides: 8,
      at: [-0.028, 0.03, 0.075, 0.115, 0.125, 0.16, 0.2, 0.21, 0.4, 0.435, 0.445, 0.48, 0.49, 0.54],
      r: (a, h) => h * fist(a, [0.13, 0.21, 0.36, 0.45], 0.86, 0.86, 1.1),
      bottom: { y: -0.004 },
    });
    const k = 0.79;
    const rows = [0.578, 0.592, 0.628, 0.64, 0.7, 0.78, 0.87, 0.94, 0.955, 0.985, 1.0];
    const rr = table([
      [0.575, 84],
      [0.625, 82],
      [0.64, 76],
      [0.7, 68],
      [0.78, 62],
      [0.87, 60],
      [0.94, 63],
      [0.955, 67],
      [1.0, 66],
    ]);
    // Broken rims: some stones of the lower and upper course stand out, some are chipped.
    const bell = p.lathe({
      cell: 'ninth',
      px,
      y,
      sides: 16,
      top: null,
      bottom: null,
      at: rows,
      r: (a) => rr(a) * px * k,
      wob: (a, w, i, j) =>
        j <= 2 ? 1 + 0.035 * rnd(i, 5) : j >= 8 ? 1 + 0.03 * rnd(i, 9) : 1 + 0.012 * rnd(i, j),
    });
    const top = bell.at(-1);
    // A gold rib on both sides where the two halves of the painting meet.
    for (const sx of [1, -1])
      p.strap({
        path: [0.632, 0.7, 0.78, 0.87, 0.945].map((a) => ({
          p: [sx * (rr(a) * px * k * 1.012), y(a), 0],
          n: [sx, 0, 0],
        })),
        wide: 0.017,
        thick: 0.0045,
        cell: 'trim',
        colour: '#c08a2c',
      });
    const stone = p.zone('#6d6861');
    const cap = (ring, h, inner, up, colour) => {
      const mid = ring.map((v) => ({ ...v, p: [v.p[0] * inner, v.p[1] + h, v.p[2] * inner] }));
      const paint = (list, sh) =>
        list.map((v) => ({
          ...v,
          uv: atlas.at('rock', 0.5 + v.p[0] * 3, 0.5 + v.p[2] * 3),
          shade: sh,
        }));
      const c = p.zone(colour);
      p.grid(
        up ? [paint(ring, 1), paint(mid, 0.9)] : [paint(mid, 0.6), paint(ring, 0.8)],
        c,
        p.group(),
        { loop: true },
      );
      return mid;
    };
    const topRing = cap(top, 0.008, 0.72, true, '#8a837a');
    const g = p.group();
    const tipUv = atlas.at('rock', 0.5, 0.5);
    topRing.forEach((v, i) =>
      p.tri(
        ...[v, topRing[(i + 1) % 16]].map((q) => ({
          ...q,
          uv: atlas.at('rock', 0.5 + q.p[0] * 3, 0.5 + q.p[2] * 3),
        })),
        { p: [0, y(1) + 0.014, 0], uv: tipUv },
        stone,
        g,
      ),
    );
    p.turn({
      cell: 'trim',
      colour: '#c08a2c',
      sides: 8,
      crease: true,
      profile: [
        [y(1) + 0.004, 0.05],
        [y(1) + 0.02, 0.046],
        [y(1) + 0.022, 0.034],
      ],
    });
    p.turn({
      cell: 'gem',
      colour: '#ec820f',
      sides: 4,
      crease: true,
      profile: [
        [y(1) + 0.012, 0.034],
        [y(1) + 0.03, 0.022],
        [y(1) + 0.036, 0.0005],
      ],
    });
    // Mouth of the bell: a dark hollow that glows from inside.
    const low = Array.from({ length: 16 }, (_, i) => {
      const w = (i / 16) * 2 * Math.PI;
      return [Math.sin(w), Math.cos(w)];
    });
    const mouth = (R, h, colour, shade, cell) =>
      low.map(([s, c]) => ({
        p: [s * R, h, c * R],
        uv: atlas.at(cell, 0.5 + s * 0.4, 0.5 + c * 0.4),
        shade,
        zone: p.zone(colour),
      }));
    const R0 = 84 * px * k;
    p.grid(
      [
        mouth(R0 * 0.8, y(0.578) - 0.001, '#5d5851', 0.9, 'rock'),
        bell[0].map((v) => ({
          ...v,
          uv: atlas.at('rock', 0.5 + v.p[0] * 3, 0.5 + v.p[2] * 3),
          zone: p.zone('#5d5851'),
        })),
      ],
      stone,
      p.group(),
      { loop: true },
    );
    p.grid(
      [
        mouth(R0 * 0.5, y(0.578) + 0.045, '#f59a24', 0.8, 'gem'),
        mouth(R0 * 0.8, y(0.578) - 0.001, '#8a5a1c', 0.8, 'gem'),
      ],
      stone,
      p.group(),
      { loop: true },
    );
    p.grid(
      [
        mouth(0.02, y(0.578) + 0.03, '#ffa934', 1, 'gem'),
        mouth(R0 * 0.5, y(0.578) + 0.045, '#f59a24', 0.8, 'gem'),
      ],
      stone,
      p.group(),
      { loop: true },
    );
    // Crown of gold points.
    for (let i = 0; i < 8; i += 1) {
      const w = i * 45;
      const d = [Math.sin(w * RAD), 0, Math.cos(w * RAD)];
      p.spike({
        o: add([0, y(1.0) + 0.002, 0], d, 0.083),
        dir: add([0, 1, 0], d, 0.25),
        r: i % 2 ? 0.016 : 0.021,
        h: i % 2 ? 0.026 : 0.038,
        sides: 4,
        colour: '#d29a30',
        cell: 'trim',
        turn: 0.5,
        up: d,
      });
    }
    return p.finish({ crease: 32, ao: { strength: 0.6 } });
  },
};
