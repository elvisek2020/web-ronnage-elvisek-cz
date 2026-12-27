// The staff and the focus of the sea watch (T2, 26 December 2026): a boat hook with a glass float hanging from it, and the float alone in its net.
// Wet dark wood, tarred rope, brass and turquoise glass; every cell belongs to another piece, so the atlas stays as it is.
import { mix, rad, V } from './mesh.js';
import { curve, FOOT, pingpong, stick } from './staffs.js';

/** Shades (the picture times this): wood that never dries, tarred rope, glass of the sea (a colour: only balls and loops take one). */
const WET = 0.74;
const TAR = 0.6;
const GLASS = [0.42, 1, 0.9];
const DARK = 0.4;

/** Turns of a rope round the piece from y0 to y1. */
const coil = (s, y0, y1, r, turns, thick = 0.0062) =>
  s.bar(
    Array.from({ length: turns * 6 + 1 }, (_, i) => {
      const f = i / (turns * 6);
      const a = f * turns * 2 * Math.PI;
      return {
        p: [Math.sin(a) * r, mix(y0, y1, f), Math.cos(a) * r],
        r: thick * (i === 0 || i === turns * 6 ? 0.5 : 1),
        t: pingpong(i / 6, 1),
        c: TAR,
      };
    }),
    'rope',
    { n: 4 },
  );
/** A circle of rope round `o`, square to the direction (`yaw`, `pitch`). */
const meridian = (o, r, yaw) => (f) => {
  const a = f * 2 * Math.PI;
  return [
    o[0] + Math.sin(a) * r * Math.sin(rad(yaw)),
    o[1] + Math.cos(a) * r,
    o[2] + Math.sin(a) * r * Math.cos(rad(yaw)),
  ];
};
/** A float of glass in its net: three ropes up and down, one round it, a knot of brass above. */
function float(s, o, r) {
  s.ball(o, r, 'orb_ridge', { n: 12, m: 8, c: GLASS });
  for (const yaw of [15, 75, 135])
    s.loop(meridian(o, r * 1.035, yaw), 0.0044, 'rope', { n: 3, segments: 14, tiles: 3, c: TAR });
  s.loop(
    (f) => [
      o[0] + Math.sin(f * 2 * Math.PI) * r * 1.04,
      o[1],
      o[2] + Math.cos(f * 2 * Math.PI) * r * 1.04,
    ],
    0.0046,
    'rope',
    { n: 3, segments: 14, tiles: 3, c: TAR },
  );
}

export const SEA_STAFFS = {
  sea_watch_staff(s) {
    s.turned(
      [
        [FOOT - 0.012, 0.001, 0],
        [FOOT + 0.002, 0.0135, 0.2],
        [FOOT + 0.05, 0.024, 0.6],
        [FOOT + 0.086, 0.027, 0.85],
        [FOOT + 0.092, 0.02, 1, 0.7],
      ],
      'brass',
      { n: 8 },
    );
    stick(
      s,
      'bell_wood',
      FOOT + 0.08,
      0.56,
      [
        [-0.75, 0.0225],
        [0, 0.0205],
        [0.56, 0.0245],
      ],
      { per: 0.26, knots: 3, rough: 0.07, sway: 0.004, start: false, seed: 23, c: WET },
    );
    // The grip and the seizing below the head.
    coil(s, -0.11, 0.11, 0.0235, 11, 0.0085);
    coil(s, 0.44, 0.505, 0.0265, 4, 0.0075);
    // Brass socket and the hook: straight up its point, forward and down the arm that carries the light.
    s.turned(
      [
        [0.515, 0.024, 0.1, 0.7],
        [0.52, 0.031, 0.3],
        [0.56, 0.0325, 0.55],
        [0.6, 0.027, 0.8],
        [0.61, 0.019, 1, 0.8],
      ],
      'brass',
      { n: 8 },
    );
    s.bar(
      curve(
        [
          [0, 0.595, 0, 0.0195],
          [0, 0.7, -0.006, 0.018],
          [0, 0.82, -0.004, 0.0145],
          [0, 0.925, 0.004, 0.0015],
        ],
        9,
      ),
      'brass',
      { n: 6 },
    );
    s.bar(
      curve(
        [
          [0, 0.74, -0.004, 0.0125],
          [0, 0.812, 0.036, 0.014],
          [0, 0.83, 0.088, 0.013],
          [0, 0.795, 0.124, 0.011],
          [0, 0.752, 0.12, 0.0085],
          [0, 0.737, 0.094, 0.002],
        ],
        15,
      ),
      'brass',
      { n: 6 },
    );
    // The float hangs in the hook.
    const o = [0, 0.662, 0.106];
    s.bar(
      [
        { p: [0, 0.75, 0.11], r: 0.0052, t: 0, c: TAR },
        { p: [0, 0.725, 0.107], r: 0.006, t: 0.5, c: TAR },
        { p: [0, 0.712, 0.106], r: 0.0115, t: 1, c: TAR },
      ],
      'rope',
      { n: 5 },
    );
    float(s, o, 0.0545);
    s.bar(
      [
        { p: [0, 0.612, 0.106], r: 0.0105, t: 0.2, c: TAR },
        { p: [0, 0.59, 0.107], r: 0.0065, t: 0.6, c: TAR },
        { p: [0, 0.566, 0.109], r: 0.009, t: 1, c: DARK },
      ],
      'rope',
      { n: 5 },
    );
  },
  sea_watch_focus(s) {
    // A peg of the railing for the fist, brass at both ends.
    s.turned(
      [
        [-0.088, 0.001, 0],
        [-0.082, 0.012, 0.2],
        [-0.072, 0.0195, 0.5],
        [-0.058, 0.0195, 0.8],
        [-0.052, 0.013, 1],
      ],
      'brass',
      { n: 8 },
    );
    s.turned(
      [
        [-0.056, 0.0135, 0, WET],
        [-0.02, 0.0165, 0.35, WET],
        [0.02, 0.0165, 0.65, WET],
        [0.05, 0.0135, 1, WET],
      ],
      'bell_wood',
      { n: 8 },
    );
    coil(s, -0.03, 0.03, 0.0175, 4, 0.0065);
    s.turned(
      [
        [0.044, 0.0145, 0.1, 0.7],
        [0.05, 0.0245, 0.3],
        [0.066, 0.036, 0.7],
        [0.078, 0.0415, 0.95],
        [0.082, 0.035, 1, 0.7],
      ],
      'brass',
      { n: 12 },
    );
    const o = [0, 0.128, 0];
    float(s, o, 0.0575);
    // Three claws of the cup hold it, a knot closes the net.
    for (let k = 0; k < 3; k += 1) {
      const a = rad(k * 120 + 45);
      const at = (e, r) => [
        Math.sin(a) * Math.cos(rad(e)) * r,
        o[1] + Math.sin(rad(e)) * r,
        Math.cos(a) * Math.cos(rad(e)) * r,
      ];
      s.bar(
        curve(
          [
            [...at(-58, 0.06), 0.008],
            [...at(-28, 0.064), 0.0085],
            [...at(4, 0.064), 0.0065],
            [...at(26, 0.061), 0.001],
          ],
          7,
        ).map((q) => ({ ...q, r: [q.r, q.r * 0.7] })),
        'brass',
        { n: 6, front: V(Math.sin(a), 0, Math.cos(a)) },
      );
    }
    s.bar(
      [
        { p: [0, 0.182, 0], r: 0.0125, t: 0.1, c: TAR },
        { p: [0.003, 0.198, 0], r: 0.0075, t: 0.5, c: TAR },
        { p: [0.001, 0.212, 0.003], r: 0.0105, t: 1, c: DARK },
      ],
      'rope',
      { n: 5 },
    );
  },
};
