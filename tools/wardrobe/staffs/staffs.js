// The twelve staffs. y = 0 is the fist, the foot stands at FOOT, heads are built as on the icon (front = +Z) and turned outwards by `turn`.
import { clamp, mix, rad, rnd, V } from './mesh.js';

export const FOOT = -0.87;
const lerpList = (list, y) => {
  let i = 1;
  while (i < list.length - 1 && list[i][0] < y) i += 1;
  const [a, b] = [list[i - 1], list[i]];
  return mix(a[1], b[1], clamp((y - a[0]) / (b[0] - a[0])));
};
/** Place in a cell for height y, the picture running to and fro. `per` = metres of one picture. */
export const pingpong = (y, per, from = 0) => {
  const f = ((((y - from) / per) % 2) + 2) % 2;
  return f > 1 ? 2 - f : f;
};
/**
 * The stick from y0 to y1: `radius` = [[y, r], ...]; `knots` = rings between the turns of the picture; `twist` turns a metre with `lobes` strands;
 * `rough` = how far the bark leaves the circle; `sway` = metres it leaves the line.
 */
export function stick(
  s,
  cell,
  y0,
  y1,
  radius,
  {
    per = 0.5,
    knots = 4,
    n = 8,
    twist = 0,
    lobes = 2,
    strand = 0.13,
    rough = 0.08,
    sway = 0.005,
    hard = false,
    end = false,
    start = true,
    seed = 1,
    drift = 0.07,
    c,
  } = {},
) {
  const turns = Math.max(1, Math.round((y1 - y0) / per));
  const rings = turns * knots;
  const path = Array.from({ length: rings + 1 }, (_, i) => {
    const y = mix(y0, y1, i / rings);
    const edge = i === 0 || i === rings ? 0 : 1;
    return {
      p: [sway * edge * (2 * rnd(seed, i, 1) - 1), y, sway * edge * (2 * rnd(seed, i, 2) - 1)],
      r: lerpList(radius, y),
      t: pingpong(i / knots, 1),
      y,
      i,
      c,
    };
  });
  s.bar(path, cell, {
    n,
    hard,
    start,
    end,
    drift,
    shape: (a, i, q) =>
      (1 + (twist ? strand * Math.cos(lobes * (a - q.y * twist * 2 * Math.PI)) : 0)) *
      (1 + rough * (2 * rnd(seed, i, Math.round(a * 10), 3) - 1)),
  });
}
/** Points on a smooth line through `P` ([x, y, z] and radius) as rings of a bar. */
export function curve(P, count, t0 = 0, t1 = 1, power = 1) {
  const at = (f, k) => {
    const x = f * (P.length - 1);
    const i = Math.min(Math.floor(x), P.length - 2);
    const u = x - i;
    const q = [P[Math.max(i - 1, 0)], P[i], P[i + 1], P[Math.min(i + 2, P.length - 1)]].map(
      (p) => p[k],
    );
    return (
      0.5 *
      (2 * q[1] +
        (q[2] - q[0]) * u +
        (2 * q[0] - 5 * q[1] + 4 * q[2] - q[3]) * u * u +
        (3 * q[1] - q[0] - 3 * q[2] + q[3]) * u ** 3)
    );
  };
  return Array.from({ length: count }, (_, i) => {
    const f = i / (count - 1);
    return {
      p: [at(f, 0), at(f, 1), at(f, 2)],
      r: Math.max(at(f, 3), 0.001),
      t: mix(t0, t1, f ** power),
    };
  });
}
const circle =
  (y, r, tilt = 0, wave = 0, waves = 3, phase = 0) =>
  (f) => {
    const a = f * 2 * Math.PI;
    return [
      Math.sin(a) * r,
      y + Math.sin(a + phase) * tilt + wave * Math.sin(a * waves + phase),
      Math.cos(a) * r,
    ];
  };
const ringOf = (s, y0, y1, r, cell, { lip = 0.004, n = 8, c } = {}) =>
  s.turned(
    [
      [y0, r - 0.006, 0, 0.6],
      [y0 + 0.002, r + lip, 0.02],
      [y0 + 0.016, r + lip, 0.16],
      [y0 + 0.019, r, 0.2],
      [y1 - 0.019, r, 0.8],
      [y1 - 0.016, r + lip, 0.84],
      [y1 - 0.002, r + lip, 0.98],
      [y1, r - 0.006, 1, 0.6],
    ],
    cell,
    { n, c },
  );

export const STAFFS = {
  apprentice_staff(s) {
    stick(
      s,
      'app_shaft',
      FOOT,
      0.47,
      [
        [FOOT, 0.026],
        [-0.5, 0.023],
        [0, 0.02],
        [0.47, 0.023],
      ],
      { per: 0.42, sway: 0.007, rough: 0.12 },
    );
    s.turned(
      [
        [0.4, 0.024, 0, 0.7],
        [0.41, 0.03, 0.05],
        [0.48, 0.028, 0.5],
        [0.55, 0.031, 0.95],
        [0.56, 0.026, 1, 0.7],
      ],
      'app_wrap',
    );
    s.bar(
      curve(
        [
          [0, 0.5, 0, 0.025],
          [-0.022, 0.62, 0, 0.029],
          [-0.012, 0.73, 0, 0.032],
          [0.045, 0.815, 0, 0.032],
          [0.13, 0.828, 0, 0.029],
          [0.183, 0.765, 0, 0.026],
          [0.178, 0.69, 0, 0.023],
          [0.142, 0.662, 0, 0.018],
        ],
        15,
      ),
      'app_crook',
      { n: 8, shape: (a, i) => 1 + 0.08 * (2 * rnd(i, a * 10) - 1) },
    );
    s.bar(
      curve(
        [
          [0, 0.75, 0, 0.026],
          [0.006, 0.81, 0, 0.022],
          [0.014, 0.865, 0, 0.02],
        ],
        3,
        0.1,
        0.4,
      ),
      'app_crook',
      { n: 6 },
    );
    s.bar(
      curve(
        [
          [-0.016, 0.6, 0.004, 0.017],
          [-0.042, 0.622, 0.008, 0.013],
        ],
        2,
        0.1,
        0.2,
      ),
      'app_crook',
      { n: 6 },
    );
  },
  ashwood_staff(s) {
    stick(
      s,
      'ash_shaft',
      FOOT,
      0.53,
      [
        [FOOT, 0.026],
        [-0.4, 0.022],
        [0, 0.02],
        [0.53, 0.023],
      ],
      { per: 0.45, sway: 0.006, rough: 0.12, seed: 2 },
    );
    ringOf(s, 0.5, 0.605, 0.029, 'ash_ring');
    s.bar(
      curve(
        [
          [0, 0.58, 0, 0.024],
          [-0.004, 0.68, 0, 0.025],
          [0.01, 0.78, 0, 0.024],
          [0.024, 0.885, 0, 0.022],
        ],
        6,
        0,
        1,
      ),
      'ash_fork',
      { n: 8, shape: (a, i) => 1 + 0.1 * (2 * rnd(i, a * 10, 4) - 1) },
    );
    s.bar(
      curve(
        [
          [0.012, 0.74, 0, 0.018],
          [0.05, 0.79, 0.004, 0.017],
          [0.078, 0.86, 0.006, 0.015],
        ],
        4,
        0.3,
        1,
      ),
      'ash_fork',
      { n: 6 },
    );
    s.bar(
      curve(
        [
          [-0.004, 0.655, 0, 0.018],
          [-0.055, 0.69, 0, 0.015],
          [-0.082, 0.735, 0, 0.011],
          [-0.1, 0.79, 0, 0.004],
        ],
        5,
        0.2,
        1,
      ),
      'ash_fork',
      { n: 6 },
    );
    s.leaf([0.02, 0.65, 0.01], [0.098, 0.735, 0.03], 0.052, { bend: 0.1 });
    s.leaf([0.02, 0.645, 0.01], [0.128, 0.622, 0.035], 0.05, { bend: 0.12, up: V(0, 0.4, 1) });
    s.leaf([0.0, 0.65, -0.01], [0.05, 0.72, -0.075], 0.045, { bend: 0.15, up: V(0, 0.8, -1) });
  },
  weaver_silk_staff(s) {
    stick(
      s,
      'web_shaft',
      FOOT,
      0.5,
      [
        [FOOT, 0.026],
        [-0.4, 0.023],
        [0, 0.021],
        [0.5, 0.025],
      ],
      { per: 0.44, sway: 0.005, rough: 0.1, seed: 3 },
    );
    s.turned(
      [
        [0.47, 0.0255, 0],
        [0.54, 0.031, 0.4],
        [0.61, 0.045, 0.8],
        [0.645, 0.056, 1],
      ],
      'web_net',
      { n: 10 },
    );
    // A large open pearl between two bent prongs, free to the front and to the back.
    const [oy, or] = [0.745, 0.0685];
    s.ball([0, oy, 0], or, 'pearl', { n: 14, m: 8, c: [1, 0.965, 0.95] });
    for (const [k, w, top] of [
      [-1, 1, 0.9],
      [1, 0.94, 0.872],
    ]) {
      s.bar(
        curve(
          [
            [k * 0.03, 0.6, 0, 0.024],
            [k * 0.07, 0.66, 0.004, 0.0235],
            [k * 0.092 * w, 0.735, 0.002, 0.021],
            [k * 0.076 * w, 0.812, -0.004, 0.0165],
            [k * 0.032, 0.862, -0.006, 0.011],
            [k * -0.012, top, -0.004, 0.002],
          ],
          9,
          0.05,
          0.75,
        ),
        'web_shaft',
        { n: 7, shape: (a, i) => 1 + 0.12 * (2 * rnd(i, a * 10, k + 3) - 1) },
      );
    }
    // Two short stubs behind and before hold it from below.
    for (const [a, h] of [
      [0, 0.69],
      [180, 0.705],
    ])
      s.bar(
        curve(
          [
            [0, 0.61, Math.cos(rad(a)) * 0.034, 0.018],
            [0, 0.655, Math.cos(rad(a)) * 0.062, 0.014],
            [0.008, h, Math.cos(rad(a)) * 0.075, 0.002],
          ],
          4,
          0.1,
          0.5,
        ),
        'web_shaft',
        { n: 5, front: V(0, 0, 1) },
      );
    // Threads lie on the prongs and run round the pearl in one curve.
    const thread = (y, tilt, phase, r, a0 = 0, a1 = 1) =>
      s.bar(
        curve(
          Array.from({ length: 9 }, (_, i) => {
            const a = (mix(a0, a1, i / 8) * 2 + phase) * Math.PI;
            const e = (y - oy + tilt * Math.sin(a)) / or;
            const q = Math.sqrt(Math.max(0.2, 1 - Math.min(e * e, 0.8))) * or + r;
            const wide = 1 + 0.42 * Math.abs(Math.sin(a)) ** 3;
            return [
              Math.sin(a) * q * wide,
              y + tilt * Math.sin(a),
              Math.cos(a) * q,
              0.0026 + 0.0008 * (i % 2),
            ];
          }),
          15,
          0.1,
          0.9,
        ),
        'silk',
        { n: 3 },
      );
    thread(0.705, 0.02, 0.1, 0.0035);
    thread(0.722, -0.03, 1.1, 0.004);
    thread(0.79, 0.022, 0.7, 0.004, 0, 0.62);
    // The torn veil: a strip of silk from the crown down the side, in rags at its end (both sides painted).
    const veil = (P, ends, back) => {
      const grid = P.map(([x, y, z, w, dx, dz], i) =>
        [-1, -0.35, 0.35, 1].map((q, k) => ({
          p: [
            x + dx * w * q,
            y - (i === P.length - 1 ? ends[k] : 0),
            z + dz * w * q + 0.006 * ((k + i) % 2),
          ],
          uv: s.uv('silk', k / 3, 1 - i / (P.length - 1)),
          c: 1 - 0.12 * ((k + i) % 2),
        })),
      );
      for (const flip of [false, true]) {
        s.group += 1;
        for (let i = 0; i + 1 < grid.length; i += 1)
          for (let k = 0; k < 3; k += 1) {
            const v = [grid[i][k], grid[i + 1][k], grid[i + 1][k + 1], grid[i][k + 1]].map((q) => ({
              ...q,
              p: [q.p[0], q.p[1], q.p[2] + (flip ? -0.0012 : 0.0012) * back],
            }));
            if (flip) s.quad(v[3], v[2], v[1], v[0]);
            else s.quad(...v);
          }
      }
    };
    veil(
      [
        [-0.05, 0.846, 0.014, 0.013, 0.7, 0.7],
        [-0.096, 0.79, 0.018, 0.02, 0.5, 0.85],
        [-0.113, 0.72, 0.016, 0.024, 0.3, 0.95],
        [-0.104, 0.645, 0.012, 0.027, 0.2, 1],
      ],
      [0.03, 0.055, 0.012, 0.04],
      1,
    );
    veil(
      [
        [0.045, 0.65, 0.022, 0.015, 0.6, 0.7],
        [0.062, 0.6, 0.026, 0.019, 0.5, 0.8],
        [0.06, 0.55, 0.026, 0.019, 0.5, 0.8],
      ],
      [0.03, 0.0, 0.045, 0.015],
      1,
    );
  },
  runecarved_staff(s) {
    stick(
      s,
      'rune_shaft',
      FOOT,
      0.6,
      [
        [FOOT, 0.03],
        [-0.4, 0.027],
        [0, 0.023],
        [0.45, 0.03],
        [0.6, 0.038],
      ],
      {
        per: 0.47,
        knots: 6,
        twist: 1.1,
        lobes: 2,
        strand: 0.12,
        rough: 0.08,
        sway: 0.004,
        seed: 4,
        drift: 0,
      },
    );
    for (const [a, h, w] of [
      [90, 0, 1],
      [270, -0.015, 1.05],
      [180, -0.05, 0.75],
      [0, -0.075, 0.6],
    ]) {
      const at = (r, y, q) => [Math.sin(rad(a)) * r * w, y, Math.cos(rad(a)) * r * w, q];
      s.bar(
        curve(
          [
            at(0.01, 0.56, 0.026),
            at(0.052, 0.635, 0.022),
            at(0.108, 0.7, 0.018),
            at(0.118, 0.775 + h * 0.5, 0.0135),
            at(0.1, 0.855 + h, 0.003),
          ],
          8,
          0,
          1,
        ),
        'rune_prong',
        {
          n: 6,
          front: V(a === 0 || a === 180 ? 1 : 0, 0, a === 0 || a === 180 ? 0 : 1),
          shape: (q, i) => 1 + 0.14 * (2 * rnd(i, q * 10, a) - 1),
        },
      );
    }
    s.gem([0, 0.655, 0], [0.004, 0.93, 0], 0.058, 'rune_crystal', {
      n: 6,
      belt: 0.5,
      second: [0.72, 0.8],
    });
    s.gem([-0.05, 0.92, 0.01], [-0.055, 0.975, 0.012], 0.012, 'rune_crystal', {
      n: 4,
      s: [0.35, 0.65],
      t: [0.4, 0.9],
    });
    s.gem([0.058, 0.9, -0.01], [0.07, 0.968, -0.014], 0.016, 'rune_crystal', {
      n: 4,
      s: [0.35, 0.65],
      t: [0.4, 0.9],
    });
    s.gem([0.006, 0.955, -0.05], [0.004, 1.0, -0.055], 0.01, 'rune_crystal', {
      n: 4,
      s: [0.35, 0.65],
      t: [0.4, 0.9],
    });
    s.loop(circle(0.625, 0.092, 0.016, 0, 3, 0.6), 0.0045, 'rune_crystal', {
      n: 3,
      segments: 20,
      t: 0.78,
      shape: (f) => 0.35 + 0.9 * Math.sin(f * Math.PI) ** 2,
    });
    s.loop(circle(0.735, 0.074, -0.014, 0, 3, 2.2), 0.0036, 'rune_crystal', {
      n: 3,
      segments: 18,
      t: 0.78,
      shape: (f) => 0.35 + 0.9 * Math.sin(f * Math.PI + 1) ** 2,
    });
  },
  guild_staff(s) {
    s.turned(
      [
        [FOOT, 0.006, 0.02, 0.7],
        [FOOT + 0.012, 0.019, 0.12],
        [FOOT + 0.03, 0.027, 0.4],
        [FOOT + 0.085, 0.027, 0.75],
        [FOOT + 0.09, 0.031, 0.8],
        [FOOT + 0.108, 0.031, 0.98],
        [FOOT + 0.11, 0.02, 1, 0.6],
      ],
      'guild_cap',
      { start: true },
    );
    stick(
      s,
      'guild_wood',
      FOOT + 0.1,
      0.56,
      [
        [FOOT, 0.024],
        [0, 0.021],
        [0.56, 0.025],
      ],
      {
        per: 0.27,
        knots: 3,
        twist: 1.6,
        strand: 0.12,
        rough: 0.05,
        sway: 0.002,
        start: false,
        seed: 5,
      },
    );
    s.turned(
      [
        [-0.13, 0.021, 0, 0.7],
        [-0.122, 0.0265, 0.04],
        [0.13, 0.0265, 0.96],
        [0.138, 0.021, 1, 0.7],
      ],
      'guild_wrap',
    );
    ringOf(s, 0.53, 0.635, 0.034, 'guild_ring', { lip: 0.006, n: 10 });
    s.bar(
      curve(
        [
          [-0.008, 0.61, 0, 0.026],
          [-0.055, 0.67, 0.004, 0.025],
          [-0.082, 0.755, 0, 0.0225],
          [-0.062, 0.835, -0.006, 0.019],
          [-0.012, 0.878, -0.01, 0.015],
          [0.03, 0.93, -0.006, 0.006],
        ],
        11,
        0,
        0.9,
      ),
      'guild_claw',
      { n: 8, shape: (a, i) => 1 + 0.09 * (2 * rnd(i, a * 10, 6) - 1) },
    );
    s.bar(
      curve(
        [
          [0.008, 0.61, 0, 0.026],
          [0.055, 0.665, -0.004, 0.024],
          [0.083, 0.74, 0, 0.021],
          [0.078, 0.81, 0.004, 0.016],
        ],
        7,
        0,
        0.85,
      ),
      'guild_claw',
      { n: 8, shape: (a, i) => 1 + 0.09 * (2 * rnd(i, a * 10, 7) - 1) },
    );
    s.bar(
      curve(
        [
          [0.081, 0.785, 0.002, 0.021],
          [0.074, 0.835, 0.006, 0.017],
          [0.05, 0.875, 0.008, 0.011],
          [0.022, 0.893, 0.008, 0.002],
        ],
        5,
        0,
        1,
      ),
      'brass',
      { n: 6 },
    );
    s.turned(
      [
        [0, 0.021, 0.5, 0.7],
        [0.004, 0.0275, 0.55],
        [0.02, 0.0275, 0.75],
        [0.024, 0.021, 0.8, 0.7],
      ].map(([y, r, t, c]) => [y, r, t, c]),
      'brass',
      { n: 6, start: true, end: true },
    );
    // The brass band sits on the left arm, not at the origin.
    const band = s.tris.splice(-6 * 2 * 3 - 12);
    for (const { v } of band)
      for (const q of v) {
        q.p.applyAxisAngle(V(0, 0, 1), rad(-12));
        q.p.x -= 0.077;
        q.p.y += 0.775;
      }
    s.tris.push(...band);
    s.ball([0.002, 0.765, 0], 0.05, 'sapphire', { n: 10, m: 6, hard: true });
  },
  glade_staff(s) {
    stick(
      s,
      'moss_shaft',
      FOOT,
      0.62,
      [
        [FOOT, 0.031],
        [-0.4, 0.027],
        [0, 0.022],
        [0.4, 0.028],
        [0.62, 0.034],
      ],
      { per: 0.48, knots: 6, rough: 0.2, sway: 0.006, seed: 6, end: true },
    );
    for (const k of [-1, 1]) {
      const beam = curve(
        [
          [k * 0.006, 0.585, 0, 0.022],
          [k * 0.05, 0.655, 0, 0.0195],
          [k * 0.088, 0.735, 0.006 * k, 0.017],
          [k * 0.083, 0.82, 0.012 * k, 0.013],
          [k * 0.062 + 0.004, 0.905, 0.01, 0.003],
        ],
        9,
      );
      s.bar(beam, 'antler', { n: 6 });
      s.bar(
        curve(
          [
            [k * 0.082, 0.71, 0, 0.014],
            [k * 0.128, 0.745, -0.006, 0.0115],
            [k * 0.148, 0.815, -0.012, 0.0025],
          ],
          4,
          0.3,
          1,
        ),
        'antler',
        { n: 6 },
      );
      s.bar(
        curve(
          [
            [k * 0.088, 0.79, 0.01, 0.011],
            [k * 0.058, 0.83, 0.02, 0.008],
            [k * 0.046, 0.87, 0.026, 0.002],
          ],
          3,
          0.5,
          1,
        ),
        'antler',
        { n: 5 },
      );
    }
    s.bar(
      curve(
        [
          [0, 0.59, -0.006, 0.018],
          [0, 0.66, -0.055, 0.014],
          [0, 0.745, -0.066, 0.003],
        ],
        4,
        0.2,
        1,
      ),
      'antler',
      { n: 5, front: V(1, 0, 0) },
    );
    s.ball([0, 0.735, 0], 0.036, 'orb_glade', {
      n: 10,
      m: 6,
      squash: [1, 1.42, 1],
      c: [1, 0.8, 0.5],
    });
    s.leaf([-0.05, 0.64, 0.01], [-0.135, 0.665, 0.02], 0.048, { up: V(0, 0.3, 1) });
    s.leaf([0.03, 0.6, 0.01], [0.105, 0.655, 0.03], 0.05);
    s.leaf([0.03, 0.585, 0], [0.11, 0.568, 0.01], 0.046, { up: V(0, 0.5, 1) });
    s.leaf([0.024, 0.49, 0.01], [0.082, 0.54, 0.03], 0.042);
    s.leaf([-0.02, 0.4, 0.012], [-0.075, 0.435, 0.03], 0.04, { up: V(0, 0.4, 1) });
    s.leaf([0, 0.55, -0.025], [0.03, 0.61, -0.09], 0.046, { up: V(0, 0.7, -1) });
  },
  lakeside_staff(s) {
    stick(
      s,
      'lake_shaft',
      FOOT,
      0.6,
      [
        [FOOT, 0.03],
        [-0.4, 0.028],
        [0, 0.022],
        [0.4, 0.029],
        [0.6, 0.036],
      ],
      {
        per: 0.47,
        knots: 5,
        twist: 1.0,
        lobes: 2,
        strand: 0.12,
        rough: 0.07,
        sway: 0.004,
        seed: 7,
        end: true,
      },
    );
    s.loop(circle(0.52, 0.036, 0.006, 0, 3, 0), 0.0125, 'rope', { n: 5, segments: 10, tiles: 2 });
    s.loop(circle(0.545, 0.037, -0.006, 0, 3, 1), 0.0125, 'rope', { n: 5, segments: 10, tiles: 2 });
    s.bar(
      curve(
        [
          [-0.012, 0.58, 0, 0.022],
          [-0.045, 0.655, 0.004, 0.018],
          [-0.066, 0.73, 0.004, 0.012],
          [-0.07, 0.775, 0.002, 0.002],
        ],
        5,
        0.55,
        0.95,
      ),
      'lake_shaft',
      { n: 6, shape: (a, i) => 1 + 0.15 * (2 * rnd(i, a * 10, 8) - 1) },
    );
    s.bar(
      curve(
        [
          [0.008, 0.58, 0, 0.026],
          [0.018, 0.66, -0.004, 0.024],
          [-0.002, 0.735, -0.006, 0.02],
          [-0.03, 0.8, -0.004, 0.012],
        ],
        5,
        0.5,
        0.95,
      ),
      'lake_shaft',
      { n: 6 },
    );
    // The silver wave: a crescent round the pearl, its crest breaks over at the top.
    const o = [0.036, 0.79];
    const wave = (list, w) =>
      list.map(([a, r, q]) => [o[0] + Math.sin(rad(a)) * r, o[1] + Math.cos(rad(a)) * r, 0, q * w]);
    s.bar(
      curve(
        wave(
          [
            [-300, 0.078, 0.002],
            [-255, 0.077, 0.013],
            [-200, 0.071, 0.021],
            [-150, 0.069, 0.025],
            [-100, 0.072, 0.024],
            [-50, 0.078, 0.02],
            [-8, 0.092, 0.015],
            [22, 0.104, 0.009],
            [40, 0.088, 0.002],
          ],
          1,
        ),
        17,
        1,
        0,
      ).map((q) => ({ ...q, r: [q.r, q.r * 0.75] })),
      'lake_silver',
      { n: 6 },
    );
    s.bar(
      curve(
        wave(
          [
            [-75, 0.085, 0.012],
            [-48, 0.108, 0.01],
            [-22, 0.114, 0.001],
          ],
          1,
        ),
        4,
        1,
        0.6,
      ),
      'lake_silver',
      { n: 5 },
    );
    s.ball([o[0], o[1], 0], 0.05, 'pearl', { n: 12, m: 7, c: [0.95, 1, 1] });
    s.bar(
      [
        { p: [0.036, 0.53, 0.012], r: [0.017, 0.0025], t: 0 },
        { p: [0.06, 0.455, 0.02], r: [0.016, 0.0025], t: 0.4 },
        { p: [0.066, 0.37, 0.014], r: [0.015, 0.0025], t: 0.75 },
        { p: [0.082, 0.29, 0.02], r: [0.011, 0.002], t: 1 },
      ],
      'lake_ribbon',
      { n: 4 },
    );
    s.bar(
      [
        { p: [0.03, 0.53, -0.018], r: [0.015, 0.0025], t: 0 },
        { p: [0.05, 0.44, -0.03], r: [0.015, 0.0025], t: 0.5 },
        { p: [0.052, 0.35, -0.026], r: [0.01, 0.002], t: 1 },
      ],
      'lake_ribbon',
      { n: 4 },
    );
    s.bar(
      [
        { p: [-0.036, 0.525, 0.012], r: 0.004, t: 0 },
        { p: [-0.05, 0.42, 0.018], r: 0.004, t: 1 },
      ],
      'rope',
      { n: 4 },
    );
    s.ball([-0.051, 0.405, 0.018], 0.0165, 'pearl', { n: 6, m: 4 });
  },
  ridge_staff(s) {
    s.gem([0, FOOT - 0.02, 0], [0, FOOT + 0.17, 0], 0.036, 'ridge_foot', {
      n: 6,
      belt: 0.5,
      chip: 0.1,
    });
    s.turned(
      [
        [FOOT + 0.1, 0.02, 0, 0.6],
        [FOOT + 0.105, 0.031, 0.03],
        [FOOT + 0.14, 0.031, 0.3],
        [FOOT + 0.145, 0.026, 0.36],
        [FOOT + 0.195, 0.026, 0.66],
        [FOOT + 0.2, 0.031, 0.72],
        [FOOT + 0.235, 0.031, 0.98],
        [FOOT + 0.24, 0.02, 1, 0.6],
      ],
      'ridge_band',
    );
    stick(
      s,
      'ridge_wood',
      FOOT + 0.22,
      0.46,
      [
        [-0.6, 0.0235],
        [0, 0.021],
        [0.46, 0.024],
      ],
      { per: 0.3, knots: 3, rough: 0.08, sway: 0.002, start: false, seed: 8 },
    );
    s.turned(
      [
        [0.4, 0.022, 0, 0.6],
        [0.405, 0.033, 0.03],
        [0.438, 0.033, 0.3],
        [0.443, 0.0275, 0.36],
        [0.488, 0.0285, 0.66],
        [0.493, 0.0355, 0.72],
        [0.528, 0.0365, 0.98],
        [0.532, 0.03, 1, 0.7],
      ],
      'ridge_neck',
    );
    s.turned(
      [
        [0.528, 0.03, 0],
        [0.56, 0.034, 0.18],
        [0.598, 0.045, 0.52],
        [0.602, 0.056, 0.56],
        [0.644, 0.058, 0.92],
        [0.65, 0.045, 1, 0.55],
        [0.645, 0.002, 1, 0.45],
      ],
      'ridge_cup',
      { n: 10 },
    );
    for (let k = 0; k < 6; k += 1) {
      const a = rad(k * 60 + 90 + 14 * (rnd(k, 1) - 0.5));
      const h = k % 3 === 0 ? 0.1 : 0.06 + 0.035 * rnd(k, 2);
      s.gem(
        [Math.sin(a) * 0.034, 0.615, Math.cos(a) * 0.034],
        [Math.sin(a) * 0.082, 0.65 + h, Math.cos(a) * 0.082],
        [0.03, 0.021],
        'shard',
        { n: 5, belt: 0.62, chip: 0.3, front: V(Math.sin(a), 0, Math.cos(a)) },
      );
    }
    s.gem([-0.004, 0.62, 0], [-0.012, 0.925, 0], 0.06, 'ridge_crystal', {
      n: 6,
      belt: 0.4,
      second: [0.72, 0.86],
    });
    s.gem([0.04, 0.64, 0.004], [0.088, 0.815, -0.004], 0.024, 'ridge_crystal', {
      n: 5,
      belt: 0.65,
    });
    s.gem([-0.01, 0.64, -0.03], [-0.03, 0.78, -0.07], 0.021, 'ridge_crystal', { n: 5, belt: 0.6 });
  },
  highland_staff(s) {
    s.turned(
      [
        [FOOT - 0.02, 0.002, 0],
        [FOOT + 0.03, 0.02, 0.3],
        [FOOT + 0.075, 0.033, 0.58],
        [FOOT + 0.12, 0.028, 0.85],
        [FOOT + 0.14, 0.022, 1],
      ],
      'high_foot',
      { n: 8 },
    );
    stick(
      s,
      'high_shaft',
      FOOT + 0.13,
      0.55,
      [
        [-0.7, 0.0235],
        [0, 0.021],
        [0.55, 0.026],
      ],
      {
        per: 0.42,
        knots: 5,
        twist: 2.2,
        lobes: 2,
        strand: 0.13,
        rough: 0.03,
        sway: 0.001,
        start: false,
        seed: 9,
      },
    );
    s.turned(
      [
        [-0.12, 0.021, 0.14, 0.6],
        [-0.115, 0.027, 0.2],
        [0.115, 0.027, 0.8],
        [0.12, 0.021, 0.86, 0.6],
      ],
      'high_wrap',
    );
    s.turned(
      [
        [0.5, 0.026, 0, 0.7],
        [0.51, 0.034, 0.1],
        [0.57, 0.037, 0.55],
        [0.62, 0.046, 1],
        [0.63, 0.03, 1, 0.5],
        [0.625, 0.001, 1, 0.4],
      ],
      'high_wrap',
      { n: 10 },
    );
    for (const k of [-1, 1]) {
      const P = [
        [k * 0.018, 0.6, 0, 0.026],
        [k * 0.058, 0.632, 0, 0.031],
        [k * 0.105, 0.668, 0, 0.032],
        [k * 0.136, 0.73, 0.004, 0.0275],
        [k * 0.132, 0.805, 0.01, 0.0215],
        [k * 0.098, 0.87, 0.014, 0.014],
        [k * 0.055, 0.905, 0.014, 0.002],
      ];
      s.bar(curve(P, 14), 'horn', { n: 8, shape: (a, i) => (i % 2 ? 1.05 : 0.95) });
    }
    // Ice, not metal: a matte surface with a breath of light, the facets differ by their own tone.
    s.gem([0, 0.625, 0], [0, 0.965, 0], [0.058, 0.051], 'high_crystal', {
      n: 6,
      belt: 0.46,
      second: [0.66, 0.9],
      tones: [
        [1, 1, 1],
        [0.5, 0.72, 0.96],
        [0.84, 0.94, 1],
        [0.36, 0.59, 0.9],
        [0.95, 0.99, 1],
        [0.64, 0.83, 0.99],
      ],
    });
  },
  ashen_staff(s) {
    stick(
      s,
      'ash_black',
      FOOT,
      0.67,
      [
        [FOOT, 0.031],
        [FOOT + 0.06, 0.029],
        [-0.3, 0.026],
        [0, 0.0225],
        [0.35, 0.028],
        [0.56, 0.032],
        [0.67, 0.042],
      ],
      { per: 0.48, knots: 6, n: 6, rough: 0.2, sway: 0.007, seed: 10, end: true },
    );
    s.at(0, 0.045, 0, () => {
      s.turned(
        [
          [0.6, 0.036, 0.72],
          [0.67, 0.058, 0.95],
          [0.675, 0.03, 1, 0.8],
          [0.67, 0.001, 0.9],
        ],
        'ash_black',
        { n: 8 },
      );
      s.ball([0, 0.768, 0], 0.062, 'ember', { n: 14, m: 8 });
      // Eight splinters, high at the sides, low where one looks into the fire.
      for (let k = 0; k < 8; k += 1) {
        const a = rad(k * 45 + 22 + 16 * (rnd(k, 3) - 0.5));
        const h = [0.055, 0.12, 0.165, 0.06, 0.06, 0.13, 0.155, 0.055][k];
        const at = (r, y, q) => [Math.sin(a) * r, y, Math.cos(a) * r, q];
        s.bar(
          curve(
            [
              at(0.034, 0.62, 0.024),
              at(0.077, 0.7, 0.022),
              at(0.09, 0.71 + h * 0.55, 0.0165),
              at(0.078 + 0.02 * rnd(k, 4), 0.72 + h * 1.12, 0.001),
            ],
            5,
          ),
          'ash_claw',
          {
            n: 6,
            hard: true,
            front: V(Math.sin(a), 0, Math.cos(a)),
            shape: (q, i) => 1 + 0.28 * (2 * rnd(i, q * 10, k, 5) - 1),
          },
        );
      }
    });
    for (const [y, a, q] of [
      [0.5, 80, 1],
      [0.36, -100, 0.9],
      [-0.42, 70, 0.9],
      [-0.6, -80, 0.8],
      [0.2, 100, 0.7],
    ]) {
      const [x, z] = [Math.sin(rad(a)), Math.cos(rad(a))];
      s.gem(
        [x * 0.012, y - 0.05 * q, z * 0.012],
        [x * 0.052 * q, y + 0.055 * q, z * 0.052 * q],
        0.02 * q,
        'black',
        { n: 4, belt: 0.45, chip: 0.2, front: V(x, 0, z) },
      );
    }
  },
  beacon_staff(s) {
    s.turned(
      [
        [FOOT - 0.02, 0.001, 0],
        [FOOT + 0.03, 0.02, 0.2],
        [FOOT + 0.045, 0.026, 0.28],
        [FOOT + 0.075, 0.021, 0.45],
        [FOOT + 0.105, 0.021, 0.6],
        [FOOT + 0.112, 0.031, 0.68],
        [FOOT + 0.135, 0.031, 0.86],
        [FOOT + 0.15, 0.022, 1],
      ],
      'beacon_foot',
      { n: 8 },
    );
    s.turned(
      [
        [FOOT + 0.14, 0.0205, 0],
        [-0.3, 0.0205, 1],
        [0.05, 0.0205, 0],
        [0.4, 0.0215, 1],
      ],
      'beacon_pole',
      { n: 10 },
    );
    s.turned(
      [
        [-0.115, 0.0205, 0.62, 0.7],
        [-0.11, 0.028, 0.66],
        [-0.09, 0.028, 0.84],
        [-0.085, 0.0205, 0.9, 0.7],
      ],
      'beacon_foot',
      { n: 8 },
    );
    s.turned(
      [
        [0.105, 0.0205, 0.62, 0.7],
        [0.11, 0.028, 0.66],
        [0.13, 0.028, 0.84],
        [0.135, 0.0205, 0.9, 0.7],
      ],
      'beacon_foot',
      { n: 8 },
    );
    s.turned(
      [
        [0.39, 0.022, 0, 0.7],
        [0.397, 0.032, 0.08],
        [0.425, 0.034, 0.25],
        [0.432, 0.025, 0.32],
        [0.5, 0.025, 0.62],
        [0.508, 0.037, 0.72],
        [0.53, 0.037, 0.9],
        [0.54, 0.03, 1],
      ],
      'beacon_neck',
      { n: 8 },
    );
    // The lantern: six panes, six posts, a blue roof.
    const six = { n: 6, hard: true, spin: 0 };
    s.turned(
      [
        [0.54, 0.028, 0, 0.8],
        [0.585, 0.07, 0.6],
        [0.592, 0.083, 0.8],
        [0.606, 0.083, 1],
        [0.608, 0.06, 1, 0.6],
      ],
      'beacon_cup',
      six,
    );
    for (let k = 0; k < 6; k += 1) {
      const [a, b] = [k, k + 1].map((q) => rad(q * 60 - 90));
      const p = (w, r, y) => [Math.sin(w) * r, y, Math.cos(w) * r];
      s.group += 1;
      const q = (w, r, y, u, t) => ({ p: p(w, r, y), uv: s.uv('beacon_glass', u, t) });
      s.quad(
        q(a, 0.062, 0.604, 0, 0),
        q(b, 0.062, 0.604, 1, 0),
        q(b, 0.069, 0.752, 1, 1),
        q(a, 0.069, 0.752, 0, 1),
      );
      s.bar(
        [
          { p: p(a, 0.068, 0.6), r: 0.007, t: 0.2 },
          { p: p(a, 0.075, 0.755), r: 0.007, t: 0.8 },
        ],
        'gold',
        { n: 4, start: false, end: false, front: V(Math.sin(a), 0, Math.cos(a)) },
      );
      s.gem(p(a, 0.083, 0.765), p(a, 0.09, 0.805), 0.008, 'gold', { n: 4, belt: 0.3 });
    }
    s.turned(
      [
        [0.75, 0.066, 0, 0.6],
        [0.752, 0.088, 0.2],
        [0.768, 0.09, 0.6],
        [0.773, 0.07, 1],
      ],
      'beacon_cup',
      six,
    );
    s.turned(
      [
        [0.77, 0.074, 0.1],
        [0.8, 0.066, 0.45],
        [0.828, 0.044, 0.8],
        [0.84, 0.026, 1],
      ],
      'beacon_pole',
      { n: 6, hard: true },
    );
    s.turned(
      [
        [0.832, 0.03, 0, 0.8],
        [0.84, 0.034, 0.1],
        [0.853, 0.03, 0.25],
        [0.862, 0.014, 0.42],
        [0.872, 0.012, 0.5],
        [0.888, 0.021, 0.7],
        [0.902, 0.016, 0.85],
        [0.932, 0.001, 1],
      ],
      'beacon_top',
      { n: 8 },
    );
  },
  ninth_voice_staff(s) {
    s.turned(
      [
        [FOOT - 0.01, 0.002, 0],
        [FOOT, 0.016, 0.12],
        [FOOT + 0.025, 0.028, 0.35],
        [FOOT + 0.05, 0.022, 0.55],
        [FOOT + 0.058, 0.033, 0.66],
        [FOOT + 0.078, 0.033, 0.86],
        [FOOT + 0.09, 0.022, 1],
      ],
      'bell_end',
      { n: 8 },
    );
    stick(
      s,
      'bell_wood',
      FOOT + 0.08,
      0.5,
      [
        [-0.75, 0.024],
        [0, 0.0215],
        [0.5, 0.027],
      ],
      {
        per: 0.26,
        knots: 3,
        twist: 1.4,
        lobes: 2,
        strand: 0.1,
        rough: 0.04,
        sway: 0.002,
        start: false,
        seed: 11,
      },
    );
    s.turned(
      [
        [-0.13, 0.021, 0, 0.7],
        [-0.124, 0.027, 0.04],
        [0.124, 0.027, 0.96],
        [0.13, 0.021, 1, 0.7],
      ],
      'bell_grip',
    );
    // Bronze vine up the wood.
    const vine = (from, to, turns, phase, r) =>
      Array.from({ length: 13 }, (_, i) => {
        const f = i / 12;
        const y = mix(from, to, f);
        const a = f * turns * 2 * Math.PI + phase;
        return {
          p: [Math.sin(a) * r, y, Math.cos(a) * r],
          r: 0.0062 * (i === 0 || i === 12 ? 0.3 : 1),
          t: pingpong(f, 0.5),
        };
      });
    s.bar(vine(0.15, 0.53, 1.75, 0.6, 0.0285), 'brass', { n: 4 });
    s.bar(vine(-0.7, -0.16, 2.25, 2.2, 0.0265), 'brass', { n: 4 });
    s.turned(
      [
        [0.485, 0.026, 0.55, 0.7],
        [0.495, 0.033, 0.62],
        [0.52, 0.034, 0.86],
        [0.53, 0.022, 0.96, 0.8],
        [0.7, 0.012, 1],
      ],
      'bell_end',
      { n: 8 },
    );
    s.gem([0, 0.465, 0.03], [0, 0.555, 0.03], [0.03, 0.012], 'bell_gem', { n: 6, belt: 0.5 });
    s.gem([0, 0.465, -0.03], [0, 0.555, -0.03], [0.03, 0.012], 'bell_gem', {
      n: 6,
      belt: 0.5,
      front: V(0, 0, -1),
    });
    s.at(
      0,
      0.055,
      0,
      () => {
        // The bell: gold rim, a wide band of burning signs, gold crown; light inside, and a glowing clapper that shows below the rim.
        s.ball([0, 0.588, 0], 0.04, 'ember', { n: 8, m: 5 });
        s.turned(
          [
            [0.596, 0.113, 0.1, 0.75],
            [0.598, 0.122, 0.3],
            [0.61, 0.124, 0.55],
            [0.62, 0.113, 0.9],
          ],
          'gold',
          { n: 14 },
        );
        s.turned(
          [
            [0.618, 0.112, 0.27],
            [0.632, 0.1, 0.33],
          ],
          'bell',
          { n: 14, span: [0.02, 0.73] },
        );
        s.turned(
          [
            [0.632, 0.102, 0.02],
            [0.664, 0.0895, 0.38],
            [0.716, 0.0785, 0.98],
          ],
          'bell_sign',
          { n: 14, span: [0, 1] },
        );
        s.turned(
          [
            [0.714, 0.0805, 0.2],
            [0.72, 0.081, 0.5],
            [0.727, 0.0765, 0.8],
          ],
          'gold',
          { n: 14 },
        );
        s.turned(
          [
            [0.725, 0.0755, 0.7],
            [0.768, 0.063, 0.84],
            [0.796, 0.046, 0.95],
            [0.806, 0.03, 1],
          ],
          'bell',
          { n: 14, span: [0.02, 0.73] },
        );
        s.turned(
          [
            [0.598, 0.113, 0.05, 0.9],
            [0.625, 0.1, 0.35, 0.9],
            [0.68, 0.078, 0.7, 0.9],
            [0.76, 0.045, 1, 0.9],
          ].reverse(),
          'bell_light',
          { n: 8 },
        );
        // The crack, light behind it.
        s.bar(
          [
            [0.0, 0.8, 0.044, 0.002],
            [0.012, 0.781, 0.058, 0.0035],
            [0.004, 0.762, 0.0665, 0.0045],
            [0.02, 0.744, 0.0705, 0.004],
            [0.012, 0.727, 0.078, 0.001],
          ].map(([x, y, z, r]) => ({ p: [x, y, z], r: [r, 0.002], t: 0.9 })),
          'bell_light',
          { n: 4 },
        );
        s.bar(
          [
            [0.0, 0.8, -0.044, 0.002],
            [-0.01, 0.778, -0.0595, 0.0035],
            [0.004, 0.756, -0.069, 0.0045],
            [-0.008, 0.728, -0.078, 0.001],
          ].map(([x, y, z, r]) => ({ p: [x, y, z], r: [r, 0.002], t: 0.9 })),
          'bell_light',
          { n: 4 },
        );
        s.turned(
          [
            [0.8, 0.042, 0.1, 0.8],
            [0.804, 0.047, 0.4],
            [0.814, 0.044, 0.7],
            [0.826, 0.022, 0.9],
            [0.834, 0.012, 1],
          ],
          'gold',
          { n: 10 },
        );
        for (let k = 0; k < 4; k += 1) {
          const a = rad(k * 90 + 45);
          s.gem(
            [Math.sin(a) * 0.04, 0.804, Math.cos(a) * 0.04],
            [Math.sin(a) * 0.05, 0.846, Math.cos(a) * 0.05],
            0.009,
            'gold',
            { n: 4, belt: 0.35 },
          );
        }
        s.at(
          0,
          0.862,
          0,
          () => s.loop(circle(0, 0.028), 0.0085, 'gold', { n: 5, segments: 10, t: 0.6 }),
          { pitch: 90 },
        );
        s.bar(
          curve(
            [
              [0.012, 0.886, 0.004, 0.0085],
              [0.05, 0.86, 0.01, 0.0085],
              [0.08, 0.8, 0.012, 0.0085],
              [0.1, 0.73, 0.014, 0.0085],
              [0.112, 0.69, 0.016, 0.006],
            ],
            6,
          ),
          'rope',
          { n: 5 },
        );
        s.bar(
          [
            { p: [0.11, 0.7, 0.016], r: 0.008, t: 0.1 },
            { p: [0.115, 0.68, 0.016], r: 0.013, t: 0.3 },
            { p: [0.12, 0.64, 0.018], r: 0.013, t: 0.9 },
          ],
          'rope',
          { n: 5 },
        );
      },
      { scale: [1.0, 1.0, 1.0] },
    );
  },
};
