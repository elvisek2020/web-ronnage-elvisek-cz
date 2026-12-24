/**
 * M6.4 (docs/milestones/M6.4.md §6, docs/modules/client-town-life.md): the wreck of the Bludice on the beach of
 * Slaniska. She lies on her side, half buried: a whole stern with the cabin windows, planks down to the sand on
 * the landward side, bare ribs towards the bow, the stump of a mast that still carries a rag of sail.
 * A builder like those of `small-props.ts`: local space, +z = the stern, base at y = 0. Everything above the knee
 * stays inside the footprint (width × depth of the prop), which the map blocks.
 */
import type { HarbourFrame } from './harbour-props';
import type { Point } from './prop-sink';

const OAK = 0xa08d76;
const OAK_DARK = 0x716151;
const OAK_PALE = 0xc4b59b;
const SALT = 0xe0dace;
const WEED = 0x6d7350;
const IRON = 0x3a302a;
const ROPE = 0xb39d74;
const SAIL = 0xd8ccb0;
const PAINT = 0xa9553f;
const GOLD = 0xb48a3c;

/** She lies over to starboard (radians), her keel this deep in the sand (share of her height). */
const HEEL = 0.46;
const SUNK = 0.26;
/** Frames from the bow (0) to the stern (1); planks run between them. */
const FRAMES = 15;
/** Strakes on each side, keel to rail. */
const STRAKES = 7;

type Hull = (t: number, a: number) => Point;

/** A point of the hull: `t` 0 = bow … 1 = stern, `a` −1 = port rail, 0 = keel, 1 = starboard rail (which lies low). Pure. */
export function wreckHull(width: number, depth: number, height: number): Hull {
  const half = width * 0.36;
  const [cos, sin] = [Math.cos(HEEL), Math.sin(HEEL)];
  return (t, a) => {
    // Full amidships, fine at the bow, a broad stern.
    const fine = Math.min(1, (t / 0.42) ** 0.62);
    const broad = half * fine * (1 - 0.24 * Math.max(0, (t - 0.6) / 0.4) ** 1.6);
    // The rails sweep up to the ends.
    const deep = height * (0.5 + 0.17 * (2 * t - 0.9) ** 2);
    const side = Math.sign(a);
    const u = Math.abs(a);
    const x = side * broad * Math.sin((Math.min(u * 1.18, 1) * Math.PI) / 2) * (1 - 0.1 * u ** 6);
    const y = deep * (0.08 * u + 0.92 * u ** (2.1 - 0.7 * (1 - fine)));
    return [
      x * cos + y * sin - width * 0.13,
      Math.max(-0.4, y * cos - x * sin + height * (0.21 - SUNK)),
      (t - 0.5) * depth * 0.93,
    ];
  };
}

const lerp = (a: Point, b: Point, k: number): Point => [
  a[0] + (b[0] - a[0]) * k,
  a[1] + (b[1] - a[1]) * k,
  a[2] + (b[2] - a[2]) * k,
];

/** How far up its frame `i` still stands on a side (share of the rail; the bow has lost most). */
function ribEnd(f: HarbourFrame, i: number, side: number): number {
  const t = i / (FRAMES - 1);
  if (t > 0.66) return 1.03;
  const wear = f.r(40 + i * 2 + (side > 0 ? 1 : 0));
  return Math.min(1.05, 0.62 + 0.5 * wear + 0.2 * t);
}

/** Highest strake that still hangs on the frames `i` and `i + 1`. */
function planked(f: HarbourFrame, i: number, side: number): number {
  const t = (i + 0.5) / (FRAMES - 1);
  // The low side is in the sand; the sea opened the upper side from the bow.
  const whole = side > 0 ? 0.32 + 0.9 * t : -0.12 + 1.35 * t;
  return Math.min(STRAKES, Math.round((whole + 0.22 * (f.r(90 + i + side * 20) - 0.5)) * STRAKES));
}

export function shipwreck(f: HarbourFrame): void {
  const { s, w, d, h, far } = f;
  const hull = wreckHull(w, d, h);
  const paint = (a: number, y: number, salt: number): number => {
    if (y < 0.55) return WEED;
    if (Math.abs(a) > 0.84) return f.r(salt) < 0.75 ? PAINT : OAK;
    const k = f.r(salt + 7);
    return k < 0.12 ? OAK_DARK : k < 0.75 ? OAK : k < 0.95 ? OAK_PALE : SALT;
  };

  // --- keel, stem and stern post -------------------------------------------------------------------
  const keel = far ? 4 : 10;
  for (let i = 0; i < keel; i++)
    s.bar(hull(i / keel, 0), hull((i + 1) / keel, 0), 0.2, OAK_DARK, {}, 4);
  const foot = hull(0, 0);
  // The stem leans forward out of the sand; its head is broken.
  const stem: Point[] = [
    foot,
    [foot[0] + 0.5, foot[1] + h * 0.2, foot[2] - d * 0.016],
    [foot[0] + 1.15, foot[1] + h * 0.46, foot[2] - d * 0.024],
    [foot[0] + 1.75, foot[1] + h * 0.66, foot[2] - d * 0.026],
  ];
  for (let i = 0; i < 3; i++) s.bar(stem[i]!, stem[i + 1]!, 0.23 - 0.03 * i, OAK_DARK, {}, 4);

  // --- frames --------------------------------------------------------------------------------------
  const steps = far ? 4 : 7;
  for (let i = 1; i < FRAMES; i += far ? 2 : 1) {
    const t = i / (FRAMES - 1);
    for (const side of [-1, 1]) {
      const end = ribEnd(f, i, side);
      let from = hull(t, 0);
      for (let k = 1; k <= steps; k++) {
        const to = hull(t, side * end * (k / steps));
        s.bar(
          from,
          to,
          0.145 - 0.05 * (k / steps),
          k === steps ? OAK_PALE : k > steps / 2 ? OAK : OAK_DARK,
          {},
          far ? 3 : 4,
        );
        from = to;
      }
    }
  }

  // --- planks --------------------------------------------------------------------------------------
  const column = far ? 2 : 1;
  for (let i = 0; i < FRAMES - 1; i += column) {
    for (const side of [-1, 1]) {
      const top = planked(f, i, side);
      for (let k = 0; k < top; k++) {
        // Single planks are missing.
        if (i < 11 && f.r(200 + i * 31 + k * 7 + side) < 0.13) continue;
        const butt = Math.floor((i + ((k * 5) % 4)) / 4);
        const [t0, t1] = [i / (FRAMES - 1), Math.min(1, (i + column) / (FRAMES - 1))];
        const [a0, a1] = [side * ((k + 0.02) / STRAKES), side * ((k + 0.985) / STRAKES)];
        // Where the row ends a plank hangs loose.
        const loose = !far && k === top - 1 ? 0.12 * f.r(300 + i + k) : 0;
        s.patch(
          1,
          1,
          (u, v) => {
            // The normals look out of the hull on both sides.
            const along = side > 0 ? u : 1 - u;
            const p = hull(t0 + (t1 - t0) * along, a0 + (a1 - a0) * v);
            return [p[0] + side * (0.13 + loose * along), p[1] - loose * along, p[2]];
          },
          // One plank runs over four frames; the butts are staggered.
          () => paint((a0 + a1) / 2, hull(t0, a0)[1], 400 + butt * 13 + k * 5 + side),
          { noAo: true, shade: 0.95 + 0.1 * f.r(500 + butt * 17 + k * 3 + side) },
        );
      }
    }
  }
  // Rails as far as they still run.
  for (const side of [-1, 1]) {
    const first = side > 0 ? 8 : 9;
    for (let i = first; i < FRAMES - 1; i++) {
      s.bar(
        hull(i / (FRAMES - 1), side * 1.02),
        hull((i + 1) / (FRAMES - 1), side * 1.02),
        0.13,
        PAINT,
        { noAo: true },
        4,
      );
    }
  }

  // --- stern: a flat transom with two dark windows ---------------------------------------------------
  const rows = far ? 3 : 7;
  for (let k = 0; k < rows; k++) {
    const [a0, a1] = [(k + 0.03) / rows, (k + 0.97) / rows];
    s.patch(
      far ? 1 : 3,
      1,
      (u, v) => {
        const a = a0 + (a1 - a0) * v;
        const p = lerp(hull(1, -a), hull(1, a), u);
        return [p[0], p[1], p[2] + 0.1 + 0.03 * (k % 2)];
      },
      () => (k === rows - 2 ? PAINT : paint(0.3, a0 * h, 600 + k)),
      { noAo: true },
    );
  }
  const cabin = (u: number, a: number): Point => lerp(hull(1, -a), hull(1, a), u);
  for (const u of [0.24, 0.5, 0.76]) {
    const at = cabin(u, 0.68);
    s.box(0.7, 0.72, 0.1, [at[0], at[1], at[2] + 0.17], 0x15191b, {
      rot: [0, 0, -HEEL],
      noAo: true,
    });
    if (far) continue;
    s.box(0.86, 0.09, 0.16, [at[0] + 0.2, at[1] + 0.35, at[2] + 0.2], GOLD, {
      rot: [0, 0, -HEEL],
      noAo: true,
    });
    s.box(0.05, 0.72, 0.14, [at[0], at[1], at[2] + 0.18], OAK_DARK, {
      rot: [0, 0, -HEEL],
      noAo: true,
    });
  }
  s.bar(hull(1, -1.03), hull(1, 1.03), 0.17, PAINT, { noAo: true }, 4);

  // --- deck beams, what is left of the deck aft, the mast ---------------------------------------------
  const across = (t: number, a: number, u: number): Point => lerp(hull(t, -a), hull(t, a), u);
  for (let i = 6; i < FRAMES; i += far ? 3 : 1) {
    const t = i / (FRAMES - 1);
    s.bar(across(t, 0.8, 0.02), across(t, 0.8, i % 3 === 1 && i < 10 ? 0.55 : 0.98), 0.1, OAK, {
      noAo: true,
    });
  }
  for (let k = 0; k < (far ? 3 : 9); k++) {
    const n = far ? 3 : 9;
    const from = 0.72 - 0.1 * f.r(700 + k);
    s.patch(
      1,
      1,
      (u, v) => {
        const p = across(from + (0.99 - from) * u, 0.83, (k + 0.06 + 0.88 * v) / n);
        return [p[0], p[1] + 0.06, p[2]];
      },
      () => (f.r(720 + k) < 0.4 ? OAK_PALE : OAK),
      { noAo: true },
    );
  }
  // The mast leans with the ship, over her low side; it broke above the yard.
  const step = hull(0.52, 0);
  const lean: Point = [Math.sin(HEEL) * 0.82, Math.cos(HEEL), 0.1];
  const up = (m: number, o = 0): Point => [
    step[0] + lean[0] * m + o,
    step[1] + lean[1] * m,
    step[2] + lean[2] * m,
  ];
  const tall = h * 0.98;
  s.bar(up(0), up(tall * 0.55), 0.26, OAK, { noAo: true }, far ? 5 : 8);
  s.bar(up(tall * 0.55), up(tall), 0.2, OAK_PALE, { noAo: true }, far ? 5 : 8);
  s.bar(up(tall), up(tall + 0.55, 0.12), 0.07, OAK_PALE, { noAo: true }, 3);
  const yardAt = up(tall * 0.8);
  const yard = (u: number): Point => [
    yardAt[0] + 0.25 - 0.35 * u,
    yardAt[1] + 0.9 * u,
    yardAt[2] + 3.4 * u,
  ];
  s.bar(yard(-1), yard(1), 0.1, OAK, { noAo: true }, far ? 4 : 6);
  // A rag of sail between the yard and the deck.
  s.patch(
    far ? 3 : 7,
    far ? 2 : 5,
    (u, v) => {
      const p = yard(-0.75 + 1.35 * u);
      const drop = (1.4 + 1.5 * Math.sin(u * 5.1 + 0.6) ** 2) * v;
      return [p[0] + 0.35 * Math.sin(v * 2.6 + u * 2), p[1] - drop, p[2] + 0.12 * Math.sin(v * 7)];
    },
    (u, v) => (v > 0.8 ? 0xb0a486 : Math.floor(u * 7) % 3 === 1 ? 0xc6b995 : SAIL),
    {
      noAo: true,
      motion: {
        kind: 'wave',
        pivot: yardAt,
        axis: [1, 0, 0],
        amount: (_x, y) => Math.max(0, yardAt[1] - y) * 0.07,
        phase: 0.4,
        speed: 1.6,
      },
    },
  );
  if (!far) {
    for (const [a, t] of [
      [-0.98, 0.42],
      [-0.98, 0.6],
      [0.96, 0.62],
    ] as const)
      s.bar(up(tall * 0.78), hull(t, a), 0.025, ROPE, { noAo: true }, 3);
  }

  if (!far) for (const part of wreckLitter(w, d)) litter(f, part);
}

/** What fell out of her: on the sand wherever it lies, sunk by a few centimetres. */
export function litter(f: Pick<HarbourFrame, 's' | 'floor'>, part: LitterPart): void {
  const { s } = f;
  const { tone } = part;
  if (part.kind === 'barrel') {
    const { x, z, yaw } = part;
    const y = f.floor(x, z) + BARREL_R - SUNK_M * 1.6;
    s.cyl(BARREL_R, BARREL_R, 0.86, [x, y, z], tone, {
      segments: 9,
      rot: [Math.PI / 2, 0, yaw],
    });
    for (const o of [-0.24, 0.24])
      s.cyl(BARREL_R + 0.02, BARREL_R + 0.02, 0.05, [x - Math.sin(yaw) * o, y, z], IRON, {
        segments: 9,
        open: true,
        rot: [Math.PI / 2, 0, yaw],
      });
    return;
  }
  const [from, to] = part.ends;
  const on = ([x, z]: readonly [number, number], up: number): Point => [
    x,
    f.floor(x, z) + part.radius - SUNK_M + up,
    z,
  ];
  s.bar(on(from, 0), on(to, part.lift), part.radius, tone, { noAo: true }, part.sides);
}

/** Loose things of the wreck lie this deep in the sand (m). */
const SUNK_M = 0.06;
const BARREL_R = 0.33;

export type LitterPart =
  | { kind: 'barrel'; x: number; z: number; yaw: number; tone: number }
  | {
      kind: 'bar';
      ends: readonly [readonly [number, number], readonly [number, number]];
      radius: number;
      /** The far end stands this much higher out of the sand (m). */
      lift: number;
      sides: number;
      tone: number;
    };

/** Planks (two boards side by side), two barrels under the stern and the anchor at the bow, in local metres. Pure. */
export function wreckLitter(w: number, d: number): LitterPart[] {
  const out: LitterPart[] = [];
  const plank = (x: number, z: number, yaw: number, length: number, tone: number) => {
    const [ux, uz] = [Math.sin(yaw), Math.cos(yaw)];
    // In pieces, so that it follows the slope of the beach.
    for (const side of [-0.075, 0.075]) {
      const at = (k: number): readonly [number, number] => [
        x + ux * length * k + uz * side,
        z + uz * length * k - ux * side,
      ];
      out.push({ kind: 'bar', ends: [at(-0.5), at(0)], radius: 0.075, lift: 0, sides: 4, tone });
      out.push({ kind: 'bar', ends: [at(0), at(0.5)], radius: 0.075, lift: 0, sides: 4, tone });
    }
  };
  plank(-w * 0.46, d * 0.16, 0.3, 2.6, OAK_PALE);
  plank(-w * 0.48, -d * 0.12, -0.5, 1.9, OAK);
  plank(w * 0.49, -d * 0.24, 0.7, 2.2, OAK_PALE);
  plank(w * 0.47, d * 0.05, -0.2, 3, OAK);
  out.push({ kind: 'barrel', x: -w * 0.33, z: d * 0.36, yaw: 0.5, tone: OAK });
  out.push({ kind: 'barrel', x: -w * 0.335, z: d * 0.27, yaw: 1.9, tone: OAK });
  const bow = -d * 0.44;
  const iron = (a: readonly [number, number], b: readonly [number, number], lift: number) =>
    out.push({ kind: 'bar', ends: [a, b], radius: 0.07, lift, sides: 5, tone: IRON });
  iron([w * 0.3, bow], [w * 0.12, bow + 1.5], 0.04);
  iron([w * 0.3, bow - 0.12], [w * 0.3 - 0.55, bow - 0.12], 0.05);
  iron([w * 0.3, bow - 0.12], [w * 0.3 + 0.5, bow + 0.25], 0);
  return out;
}
