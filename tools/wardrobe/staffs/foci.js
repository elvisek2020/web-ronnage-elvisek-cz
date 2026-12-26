// The ten things of the left hand. y = 0 is the fist, +Y points out of it past the thumb; balls without a grip hover over the back of the hand.
import { rad, rnd, V } from './mesh.js';
import { curve } from './staffs.js';

const around = (a, r, y) => [Math.sin(rad(a)) * r, y, Math.cos(rad(a)) * r];
/** A claw that leaves the cup and bends round the ball. `list` = [angle over the horizon, distance from the middle of the ball, thickness]. */
const claw = (
  s,
  cell,
  a,
  o,
  list,
  { n = 6, count = 6, flat = 0.8, lean = 0, t0 = 0, t1 = 1 } = {},
) =>
  s.bar(
    curve(
      list.map(([e, r, q], i) => {
        const w = rad(a + lean * i);
        return [
          Math.sin(w) * Math.cos(rad(e)) * r,
          o + Math.sin(rad(e)) * r,
          Math.cos(w) * Math.cos(rad(e)) * r,
          q,
        ];
      }),
      count,
      t0,
      t1,
    ).map((q) => ({ ...q, r: [q.r, q.r * flat] })),
    cell,
    { n, front: V(Math.sin(rad(a)), 0, Math.cos(rad(a))) },
  );
/** Facets of broken stone. */
const STONE = [1, 0.62, 0.84, 0.5, 0.95, 0.72, 0.88].map((x) => [x, x, x]);
const SLATE = STONE.map(([x]) => [0.84 * x, 0.95 * x, 1.1 * x]);
const O = 0.128;
const R = 0.05;
const H = 0.135;

export const FOCI = {
  /** y = 0 is the fist: the loop goes through it, the charm hangs below (mount `hang`). */
  willow_charm(s) {
    // Six withies round a drop of green glass.
    const c = -0.2;
    for (let k = 0; k < 6; k += 1) {
      const a0 = k * 60 + 15;
      const dir = k % 2 ? 1 : -1;
      const P = [
        [0, -0.082, 0.006],
        [0.1, -0.05, 0.0065],
        [0.45, 0, 0.007],
        [0.8, 0.045, 0.0065],
        [1, 0.088, 0.005],
      ].map(([f, y, q]) => [
        ...around(
          a0 + dir * 75 * f,
          [0.007, 0.03, 0.041, 0.027, 0.007][Math.round(f * 4 - 0.1 + (f === 0.1 ? 0.7 : 0))] ??
            0.03,
          c + y,
        ),
        q,
      ]);
      s.bar(curve(P, 7), 'twig', { n: 5, front: V(Math.sin(rad(a0)), 0, Math.cos(rad(a0))) });
    }
    s.ball([0, c, 0], 0.0235, 'jade', { n: 10, m: 6 });
    s.ball([0, c + 0.1, 0], 0.0125, 'bell_end', { n: 8, m: 5 });
    s.bar(
      curve(
        [
          [0, c + 0.105, 0, 0.0055],
          [-0.012, c + 0.14, 0, 0.0055],
          [-0.018, 0, 0, 0.0055],
          [0, 0.03, 0.002, 0.0055],
          [0.02, 0, 0, 0.0055],
          [0.013, c + 0.14, 0, 0.0055],
          [0.002, c + 0.105, 0, 0.0055],
        ],
        14,
      ),
      'cord',
      { n: 5 },
    );
    s.leaf([0.022, c + 0.055, 0.01], [0.062, c + 0.028, 0.02], 0.026, { up: V(0, 0.3, 1) });
    s.leaf([-0.034, c - 0.02, 0.012], [-0.055, c - 0.066, 0.022], 0.026, { up: V(-0.2, 0, 1) });
    s.leaf([0.034, c - 0.022, -0.012], [0.056, c - 0.062, -0.022], 0.026, { up: V(0.2, 0, -1) });
    s.leaf([-0.02, c + 0.055, -0.012], [-0.056, c + 0.04, -0.03], 0.026, { up: V(0, 0.3, -1) });
  },
  /** Hangs from the fist like the charm; the sign is on both sides. */
  chalk_rune_focus(s) {
    const c = -0.155;
    const r = 0.066;
    const N = 18;
    const edge = (k, q = 1) => {
      const a = (k * 2 * Math.PI) / N;
      const w = 1 - 0.035 * rnd(k % N, 6);
      return [Math.sin(a) * r * w * q, c + Math.cos(a) * r * w * q];
    };
    for (const side of [1, -1]) {
      const g = (s.group += 1);
      const at = (x, y, z, q) => ({
        p: [x, y, z * side],
        uv: s.uv('chalk', 0.5 + (x / r) * 0.485, 0.5 + ((y - c) / r) * 0.485),
        c: q,
      });
      for (let k = 0; k < N; k += 1) {
        const [a, b] = [edge(k, 0.93), edge(k + 1, 0.93)];
        const [mid, p, q] = [at(0, c, 0.0095, 1), at(...a, 0.0085, 1), at(...b, 0.0085, 1)];
        if (side > 0) s.tri(mid, q, p, g);
        else s.tri(mid, p, q, g);
        const [A, B] = [edge(k), edge(k + 1)];
        const [x, y] = [at(...A, 0, 0.85), at(...B, 0, 0.85)];
        if (side > 0) s.quad(p, q, y, x, g + 5000);
        else s.quad(q, p, x, y, g + 5000);
      }
    }
    // The cord goes through the upper edge, a knot, and up into the fist; one end hangs down beside the disc.
    s.at(0, c + r, 0, () =>
      s.loop(
        (q) => [0, Math.cos(q * 2 * Math.PI) * 0.018, Math.sin(q * 2 * Math.PI) * 0.0165],
        0.005,
        'cord',
        { n: 5, segments: 10 },
      ),
    );
    s.ball([0, c + r + 0.024, 0], 0.0105, 'twig', { n: 6, m: 4 });
    s.bar(
      curve(
        [
          [0, c + r + 0.026, 0, 0.0055],
          [-0.01, c + r + 0.06, 0, 0.0055],
          [-0.018, 0, 0, 0.0055],
          [0, 0.03, 0.002, 0.0055],
          [0.02, 0, 0, 0.0055],
          [0.011, c + r + 0.06, 0, 0.0055],
          [0, c + r + 0.026, 0, 0.0055],
        ],
        14,
      ),
      'cord',
      { n: 5 },
    );
    s.bar(
      curve(
        [
          [0.006, c + r + 0.024, 0, 0.0045],
          [0.04, c + r + 0.014, 0.004, 0.0045],
          [0.07, c + r - 0.03, 0.008, 0.0045],
          [0.076, c + 0.006, 0.006, 0.0045],
          [0.076, c - 0.01, 0.006, 0.0085],
          [0.077, c - 0.026, 0.006, 0.005],
          [0.08, c - 0.05, 0.006, 0.0075],
        ],
        11,
      ),
      'cord',
      { n: 5 },
    );
  },
  guild_focus(s) {
    s.turned(
      [
        [-0.072, 0.002, 0.02],
        [-0.066, 0.012, 0.15],
        [-0.056, 0.0175, 0.4],
        [-0.045, 0.015, 0.8],
        [-0.044, 0.012, 1, 0.7],
      ],
      'guild_cap',
      { n: 8 },
    );
    s.turned(
      [
        [-0.046, 0.0125, 0],
        [0, 0.0145, 0.5],
        [0.04, 0.0135, 1],
      ],
      'guild_grip',
      { n: 8 },
    );
    s.turned(
      [
        [0.036, 0.012, 0, 0.7],
        [0.04, 0.019, 0.05],
        [0.05, 0.019, 0.14],
        [0.052, 0.0155, 0.18],
        [0.078, 0.033, 0.85],
        [0.082, 0.028, 1, 0.6],
        [0.081, 0.001, 1, 0.5],
      ],
      'guild_cup',
      { n: 10 },
    );
    s.ball([0, O, 0], R, 'orb_guild', { n: 14, m: 8 });
    for (let k = 0; k < 5; k += 1)
      claw(s, 'brass', k * 72 + 36, O, [
        [-62, 0.05, 0.008],
        [-38, 0.064, 0.0095],
        [-10, 0.0665, 0.008],
        [18, 0.061, 0.0045],
        [34, 0.056, 0.0012],
      ]);
    s.turned(
      [
        [O + 0.046, 0.017, 0, 0.8],
        [O + 0.05, 0.018, 0.3],
        [O + 0.054, 0.01, 0.6],
        [O + 0.064, 0.001, 1],
      ],
      'guild_cap',
      { n: 8 },
    );
  },
  glade_focus(s) {
    s.ball([0, H, 0], R, 'orb_glade', { n: 14, m: 8, c: [1, 0.8, 0.5] });
    const vine = (yaw, roll, phase, r, q) =>
      s.at(
        0,
        H,
        0,
        () =>
          s.loop(
            (f) => {
              const a = f * 2 * Math.PI;
              const w = r + 0.004 * Math.sin(a * 3 + phase);
              return [Math.sin(a) * w, 0.011 * Math.sin(a * 2 + phase), Math.cos(a) * w];
            },
            q,
            'vine',
            { n: 5, segments: 15, tiles: 2 },
          ),
        { yaw, roll },
      );
    vine(20, 62, 0.4, 0.0565, 0.0105);
    vine(110, 48, 2.0, 0.057, 0.01);
    vine(-40, -24, 3.6, 0.057, 0.0095);
    vine(70, 12, 5.0, 0.055, 0.0085);
    // The knot of stems the ball rests in, and two large leaves over it.
    for (const [a, d] of [
      [30, 1],
      [150, -1],
      [270, 1],
    ])
      s.bar(
        curve(
          [
            [...around(a, 0.052, H + 0.004), 0.008],
            [...around(a + 24 * d, 0.05, H - 0.03), 0.0115],
            [...around(a + 52 * d, 0.03, H - 0.056), 0.0125],
            [...around(a + 100 * d, 0.004, H - 0.068), 0.007],
          ],
          6,
        ),
        'vine',
        { n: 5 },
      );
    for (const [a, e, l] of [
      [20, 62, 0.066],
      [200, 50, 0.06],
      [75, 30, 0.042],
      [150, 48, 0.044],
      [245, 10, 0.044],
      [285, 38, 0.046],
      [320, -12, 0.04],
      [40, -28, 0.04],
      [130, -26, 0.038],
    ]) {
      const d = V(
        Math.sin(rad(a)) * Math.cos(rad(e)),
        Math.sin(rad(e)),
        Math.cos(rad(a)) * Math.cos(rad(e)),
      );
      const from = d
        .clone()
        .multiplyScalar(0.06)
        .add(V(0, H, 0));
      const to = from
        .clone()
        .addScaledVector(d, l * 0.72)
        .add(V(Math.cos(rad(a)) * l * 0.5, l * 0.42, -Math.sin(rad(a)) * l * 0.5));
      s.leaf(from, to, l * 0.62, { up: V(d.z, 0.5, -d.x), bend: 0.1 });
    }
  },
  lakeside_focus(s) {
    for (const [k, a] of [20, 140, 260].entries())
      s.bar(
        curve(
          [
            [...around(a, 0.008, -0.074 - 0.006 * k), 0.0085],
            [...around(a, 0.008, 0.0), 0.0095],
            [...around(a, 0.011, 0.052), 0.0095],
          ],
          3,
          0,
          0.6,
        ),
        'lake_shaft',
        { n: 6 },
      );
    s.turned(
      [
        [-0.055, 0.016, 0.16, 0.7],
        [-0.05, 0.02, 0.2],
        [0, 0.021, 0.6],
        [0.046, 0.021, 0.97],
        [0.05, 0.017, 1, 0.7],
      ],
      'lake_grip',
      { n: 8 },
    );
    s.turned(
      [
        [0.046, 0.015, 0, 0.6],
        [0.056, 0.024, 0.3],
        [0.074, 0.036, 0.8],
        [0.078, 0.03, 1, 0.6],
      ],
      'ridge_neck',
      { n: 10, c: 1 },
    );
    s.ball([0, O, 0], R, 'orb_lakeside', { n: 14, m: 8, c: [0.75, 1, 0.97] });
    // Silver waves, all running the same way round.
    for (const [k, a] of [0, 72, 144, 216, 288].entries()) {
      const h = k % 2 ? 0.8 : 1;
      claw(
        s,
        'lake_silver',
        a,
        O,
        [
          [-60, 0.051, 0.012],
          [-34, 0.0625, 0.0135],
          [-4 * h, 0.066, 0.0125],
          [26 * h, 0.069, 0.0085],
          [46 * h, 0.072, 0.0012],
        ],
        { lean: 21, count: 7, flat: 0.55, t0: 0.1, t1: 0.95 },
      );
    }
    s.bar(
      [
        { p: [0.02, 0.046, 0.01], r: 0.0032, t: 0 },
        { p: [0.038, 0.01, 0.014], r: 0.0032, t: 1 },
      ],
      'rope',
      { n: 4 },
    );
    s.ball([0.041, 0, 0.015], 0.0115, 'pearl', { n: 8, m: 5 });
  },
  ridge_focus(s) {
    s.ball([0, H, 0], R, 'orb_ridge', { n: 14, m: 8, c: [0.42, 0.72, 1] });
    // A broken shell: closed below, long splinters that overlap at the sides, open where the sign burns.
    let i = 0;
    for (const [count, e0, e1, r1, w, off] of [
      [5, -94, -38, 0.061, 0.033, 0],
      [5, -58, 2, 0.068, 0.026, 30],
      [3, -22, 48, 0.073, 0.023, 66],
      [2, 38, 82, 0.068, 0.02, 100],
    ])
      for (let k = 0; k < count; k += 1) {
        i += 1;
        const a = rad(off + (k * 360) / count + 18 * (rnd(i, 1) - 0.5));
        const p = (e, r) => [
          Math.sin(a) * Math.cos(rad(e)) * r,
          H + Math.sin(rad(e)) * r,
          Math.cos(a) * Math.cos(rad(e)) * r,
        ];
        const up = 14 * (rnd(i, 2) - 0.5);
        s.gem(p(e0 + up, 0.056), p(e1 + up, r1 + 0.008 * rnd(i, 3)), [w, w * 0.6], 'shard', {
          n: 5,
          belt: 0.42,
          chip: 0.28,
          second: [0.74, 0.66],
          front: V(Math.sin(a), 0, Math.cos(a)),
          tones: SLATE,
        });
      }
  },
  highland_focus(s) {
    s.bar(
      curve(
        [
          [0.012, -0.088, 0, 0.0015],
          [0.002, -0.07, 0, 0.012],
          [-0.001, -0.05, 0, 0.0155],
          [0, -0.035, 0, 0.0145],
        ],
        5,
        0,
        0.6,
      ),
      'horn',
      { n: 8 },
    );
    s.turned(
      [
        [-0.042, 0.0145, 0, 0.7],
        [-0.038, 0.0165, 0.05],
        [0.036, 0.0165, 0.95],
        [0.04, 0.014, 1, 0.7],
      ],
      'high_wrap',
      { n: 8 },
    );
    s.turned(
      [
        [0.034, 0.015, 0],
        [0.052, 0.022, 0.4],
        [0.074, 0.034, 0.9],
        [0.08, 0.02, 1, 0.6],
      ],
      'horn',
      { n: 10 },
    );
    s.ball([0, O, 0], R, 'orb_highland', { n: 14, m: 8 });
    for (const [a, h] of [
      [90, 1],
      [270, 1],
      [0, 0.42],
      [180, 0.42],
    ])
      claw(
        s,
        'horn',
        a,
        O,
        [
          [-62, 0.052, 0.015],
          [-40, 0.067, 0.0165],
          [-26 + 20 * h, 0.075, 0.014],
          [-8 + 36 * h, 0.075, 0.0095],
          [58 * h, 0.07, 0.0012],
        ],
        { n: 6, count: 9, flat: 0.9 },
      );
  },
  ashen_focus(s) {
    s.ball([0, H, 0], R, 'orb_ashen', { n: 14, m: 8 });
    let i = 40;
    for (const [count, e0, e1, r1, w, off] of [
      [5, -94, -40, 0.061, 0.034, 0],
      [5, -60, 0, 0.069, 0.028, 30],
      [3, -20, 46, 0.075, 0.025, 66],
      [2, 36, 82, 0.072, 0.021, 95],
    ])
      for (let k = 0; k < count; k += 1) {
        i += 1;
        const a = rad(off + (k * 360) / count + 26 * (rnd(i, 1) - 0.5));
        const p = (e, r) => [
          Math.sin(a) * Math.cos(rad(e)) * r,
          H + Math.sin(rad(e)) * r,
          Math.cos(a) * Math.cos(rad(e)) * r,
        ];
        const up = 18 * (rnd(i, 2) - 0.5);
        s.gem(p(e0 + up, 0.056), p(e1 + up, r1 + 0.011 * rnd(i, 3)), [w, w * 0.62], 'black', {
          n: 5,
          belt: 0.45,
          chip: 0.34,
          second: [0.72, 0.7],
          front: V(Math.sin(a), 0, Math.cos(a)),
          tones: STONE,
        });
      }
    // Two chips drift off.
    s.gem([0.052, H + 0.05, 0.012], [0.066, H + 0.082, 0.014], 0.01, 'black', { n: 4, chip: 0.2 });
    s.gem([-0.03, H + 0.066, -0.03], [-0.04, H + 0.092, -0.036], 0.009, 'black', {
      n: 4,
      chip: 0.2,
    });
  },
  beacon_focus(s) {
    s.turned(
      [
        [-0.085, 0.001, 0.0],
        [-0.062, 0.0125, 0.16],
        [-0.052, 0.018, 0.24],
        [-0.045, 0.019, 0.3],
        [-0.04, 0.014, 0.36],
        [0, 0.0125, 0.5],
        [0.034, 0.015, 0.68],
        [0.04, 0.0215, 0.74],
        [0.05, 0.0215, 0.84],
        [0.054, 0.016, 0.88],
        [0.076, 0.026, 1],
        [0.08, 0.01, 1, 0.6],
      ],
      'beacon_grip',
      { n: 8 },
    );
    s.ball([0, O, 0], R, 'orb_beacon', { n: 14, m: 8 });
    for (let k = 0; k < 6; k += 1) {
      const h = k % 2 ? 0.62 : 1;
      claw(
        s,
        'gold',
        k * 60 + 30,
        O,
        [
          [-66, 0.05, 0.009],
          [-40, 0.063, 0.0125],
          [-8 * h, 0.0665, 0.0105],
          [22 * h, 0.063, 0.0055],
          [40 * h, 0.061, 0.001],
        ],
        { flat: 0.6 },
      );
    }
    for (let k = 0; k < 3; k += 1)
      claw(
        s,
        'gold',
        k * 120 + 10,
        O,
        [
          [88, 0.056, 0.008],
          [66, 0.0585, 0.0105],
          [42, 0.0565, 0.001],
        ],
        { count: 4, flat: 0.5 },
      );
    s.gem([0, O + 0.05, 0], [0.006, O + 0.078, 0], 0.0105, 'gold', { n: 5, belt: 0.35 });
  } /** A bell turned mouth up, as if it listened: one light in it, nine stones of the watch round its rim. All cells are those of other pieces. */,
  ninth_voice_focus(s) {
    s.turned(
      [
        [-0.09, 0.001, 0],
        [-0.082, 0.011, 0.12],
        [-0.07, 0.0175, 0.35],
        [-0.058, 0.0145, 0.55],
        [-0.054, 0.02, 0.66],
        [-0.044, 0.02, 0.86],
        [-0.04, 0.013, 1],
      ],
      'bell_end',
      { n: 8 },
    );
    s.turned(
      [
        [-0.044, 0.0125, 0],
        [0, 0.0145, 0.5],
        [0.034, 0.013, 1],
      ],
      'bell_grip',
      { n: 8 },
    );
    s.turned(
      [
        [0.03, 0.012, 0.5, 0.7],
        [0.034, 0.0205, 0.62],
        [0.046, 0.0205, 0.86],
        [0.049, 0.014, 1, 0.8],
      ],
      'bell_end',
      { n: 8 },
    );
    // The bell: shoulder, a band of burning signs, golden lip; light comes up from its bottom.
    s.turned(
      [
        [0.045, 0.012, 0.98, 0.8],
        [0.05, 0.028, 0.95],
        [0.058, 0.0415, 0.84],
        [0.066, 0.047, 0.74],
      ],
      'bell',
      { n: 14, span: [0.02, 0.73] },
    );
    s.turned(
      [
        [0.0655, 0.0485, 0.02],
        [0.08, 0.051, 0.5],
        [0.0965, 0.0565, 0.98],
      ],
      'bell_sign',
      { n: 14, span: [0, 1] },
    );
    s.turned(
      [
        [0.0955, 0.058, 0.1],
        [0.102, 0.0665, 0.4],
        [0.108, 0.0675, 0.7],
        [0.11, 0.061, 0.95],
      ],
      'gold',
      { n: 14 },
    );
    // Its inside, seen from above between the stones and the light.
    const inside = [
      [0.109, 0.0615, 0.4],
      [0.085, 0.05, 0.6],
      [0.064, 0.036, 0.85],
      [0.058, 0.001, 1],
    ].map(([y, r, t]) =>
      Array.from({ length: 10 }, (_, k) => ({
        p: around(k * 36, r, y),
        uv: s.uv('bell_light', 0.5, t),
      })),
    );
    const g = (s.group += 1);
    for (let i = 0; i + 1 < inside.length; i += 1)
      for (let k = 0; k < 10; k += 1) {
        const m = (k + 1) % 10;
        s.quad(inside[i][k], inside[i][m], inside[i + 1][m], inside[i + 1][k], g);
      }
    const light = 0.142;
    s.ball([0, light, 0], 0.047, 'orb_ridge', { n: 14, m: 8, c: [0.5, 1, 0.84] });
    // Nine standing stones, no two of the same height.
    for (let k = 0; k < 9; k += 1) {
      const a = k * 40 + 20;
      const h = 0.038 + 0.018 * rnd(k, 3);
      s.gem(around(a, 0.0635, 0.104), around(a + 4, 0.0665, 0.108 + h), [0.0135, 0.0085], 'shard', {
        n: 5,
        belt: 0.4,
        chip: 0.18,
        second: [0.8, 0.72],
        front: V(Math.sin(rad(a)), 0, Math.cos(rad(a))),
        tones: STONE,
      });
    }
  },
};
