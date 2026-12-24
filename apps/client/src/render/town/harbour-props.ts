/**
 * M6.3 (docs/modules/client-town-life.md): the working things of the port and the streets that came
 * with the art review: fish barrels and lobster baskets, heaps of nets, coils of rope, a trough, a hull
 * turned over for tarring and bunting.
 * Builders like those of `small-props.ts`: local space, +z = front, base at y = 0.
 */
import { TorusGeometry } from 'three';
import type { MapProp } from '@ronnage/content-schema';
import type { Point, PropSink } from './prop-sink';
import type { TownMotion } from './town-animation';
import { townHash } from './town-models';
import { CLOTH_TINTS } from './town-palette';

export interface HarbourFrame {
  readonly s: PropSink;
  readonly w: number;
  readonly d: number;
  readonly h: number;
  readonly far: boolean;
  readonly r: (salt: number) => number;
  readonly prop: MapProp;
  /** Height of the ground at a local point over the base of the prop (m). */
  readonly floor: (x: number, z: number) => number;
}

const WOOD = 0x9a7146;
const WOOD_DARK = 0x5f4229;
const ROPE = 0xc2a878;
const ROPE_DARK = 0xa58a5c;
const IRON = 0x2f343a;
const STONE = 0xb3ada0;
const STONE_DARK = 0x8b857a;

/** A flat coil of rope lying at `at`: `turns` rings, the loose end running off. */
export function ropeCoil(f: HarbourFrame, at: Point, radius: number, turns: number): void {
  for (let i = 0; i < turns; i++) {
    const g = new TorusGeometry(radius * (1 - 0.06 * (i % 3)), 0.042, 4, 10);
    g.rotateX(Math.PI / 2);
    g.rotateY(i * 0.7);
    f.s.add(g.translate(at[0], at[1] + 0.04 + i * 0.062, at[2]), i % 2 ? ROPE_DARK : ROPE);
  }
  f.s.bar(
    [at[0] + radius, at[1] + 0.05, at[2]],
    [at[0] + radius * 1.7, at[1] + 0.03, at[2] + radius * 1.1],
    0.036,
    ROPE,
    {},
    4,
  );
}

/** A round lobster basket: hoops and lengthwise withies. */
function lobsterBasket(f: HarbourFrame, x: number, z: number, yaw: number): void {
  const { s } = f;
  const [c, n] = [Math.cos(yaw), Math.sin(yaw)];
  const p = (u: number, y: number, v: number): Point => [x + u * c + v * n, y, z - u * n + v * c];
  const arch = (u: number) => {
    const steps = 6;
    for (let i = 0; i < steps; i++) {
      const a = (i / steps) * Math.PI;
      const b = ((i + 1) / steps) * Math.PI;
      s.bar(
        p(u, 0.03 + Math.sin(a) * 0.32, Math.cos(a) * 0.27),
        p(u, 0.03 + Math.sin(b) * 0.32, Math.cos(b) * 0.27),
        0.026,
        WOOD_DARK,
        { noAo: true },
        3,
      );
    }
  };
  for (const u of [-0.4, -0.13, 0.13, 0.4]) arch(u);
  for (let i = 0; i <= 8; i++) {
    const a = (i / 8) * Math.PI;
    s.bar(
      p(-0.42, 0.03 + Math.sin(a) * 0.32, Math.cos(a) * 0.27),
      p(0.42, 0.03 + Math.sin(a) * 0.32, Math.cos(a) * 0.27),
      0.017,
      i % 2 ? ROPE : ROPE_DARK,
      { noAo: true },
      3,
    );
  }
  s.box(0.84, 0.03, 0.54, [x, 0.02, z], WOOD, { rot: [0, yaw, 0] });
}

/** Heads and tails of a catch over a rim of the radius `q`. */
function catchOf(f: HarbourFrame, at: Point, q: number, count: number): void {
  for (let i = 0; i < count; i++) {
    const a = i * 2.4 + f.r(300 + i);
    const k = q * Math.sqrt((i + 0.4) / count) * 0.8;
    const tone = [0x9fb4c0, 0xc4ced1, 0x7f97a6, 0xcf8a6a][Math.floor(f.r(320 + i) * 4)] ?? 0x9fb4c0;
    f.s.blob(
      [0.05, 0.035, 0.16],
      [at[0] + Math.sin(a) * k, at[1] + 0.02 * (i % 3), at[2] + Math.cos(a) * k],
      tone,
      { noAo: true, rot: [0.1 * (i % 3), a * 1.7, 0], shade: 1.15 },
    );
  }
}

/** Open fish barrels, a flat basket of the catch and a lobster basket. */
export function fishBarrels(f: HarbourFrame): void {
  const { s, far } = f;
  const flip = f.r(20) < 0.5 ? -1 : 1;
  const tub = (x: number, z: number, h: number, q: number) => {
    s.lathe(
      [
        [q * 0.86, 0],
        [q, h * 0.4],
        [q * 0.95, h],
        [q * 0.84, h],
        [q * 0.84, h * 0.82],
      ],
      [x, 0, z],
      f.r(30) < 0.5 ? WOOD : 0x86633f,
      { segments: far ? 6 : 10 },
    );
    if (far) return;
    for (const t of [0.18, 0.78])
      s.cyl(q * 1.0, q * 0.99, 0.05, [x, h * t, z], IRON, { segments: 10, open: true });
    s.cyl(q * 0.84, q * 0.84, 0.02, [x, h * 0.86, z], 0xdfe9ec, { segments: 10, noAo: true });
    catchOf(f, [x, h * 0.9, z], q, 9);
  };
  tub(flip * -0.4, -0.12, 0.74, 0.33);
  tub(flip * 0.34, -0.2, 0.62, 0.3);
  if (far) return;
  s.lathe(
    [
      [0.2, 0],
      [0.3, 0.2],
      [0.27, 0.21],
    ],
    [flip * 0.02, 0, 0.46],
    ROPE,
    { segments: 10 },
  );
  catchOf(f, [flip * 0.02, 0.2, 0.46], 0.27, 7);
  lobsterBasket(f, flip * 0.72, 0.42, 0.5 + f.r(31));
}

/** A heap of nets with floats, two lobster baskets and a coil. */
export function netHeap(f: HarbourFrame): void {
  const { s, far } = f;
  const tone = f.r(1) < 0.5 ? 0x4f7a72 : 0x7d6648;
  for (const [i, [x, y, z, k]] of (
    [
      [0, 0.14, 0, 0.52],
      [0.34, 0.1, 0.16, 0.36],
      [-0.32, 0.1, 0.1, 0.38],
      [0.05, 0.3, -0.05, 0.3],
    ] as const
  ).entries()) {
    s.blob([k, k * 0.45, k * 0.8], [x, y, z], i % 2 ? tone : tone + 0x0a0a08, {
      detail: far ? 0 : 1,
      lumpy: 0.2,
      rot: [0, i, 0],
    });
  }
  if (far) return;
  for (let i = 0; i < 26; i++) {
    const a = f.r(40 + i) * 6.28;
    const b = a + 0.7 + f.r(70 + i);
    const q = 0.3 + 0.28 * f.r(100 + i);
    s.bar(
      [Math.sin(a) * q, 0.33 - q * 0.4, Math.cos(a) * q * 0.8],
      [Math.sin(b) * q * 0.9, 0.36 - q * 0.4, Math.cos(b) * q * 0.75],
      0.01,
      0xa99f86,
      {},
      3,
    );
  }
  for (let i = 0; i < 9; i++) {
    const a = i * 0.72 + f.r(130 + i);
    s.blob(
      [0.065, 0.055, 0.065],
      [Math.sin(a) * 0.58, 0.09 + 0.12 * f.r(140 + i), Math.cos(a) * 0.46],
      i % 3 === 0 ? 0xc2502f : 0xd9a24f,
      { detail: 0 },
    );
  }
  lobsterBasket(f, 0.95, -0.12, 0.3);
  if (f.r(3) < 0.6) lobsterBasket(f, -0.95, 0.02, -0.5);
}

/** Coils of rope beside a hawser wound on a post. */
export function ropeCoils(f: HarbourFrame): void {
  if (f.far) return;
  ropeCoil(f, [-0.3, 0, 0], 0.36, 5);
  ropeCoil(f, [0.42, 0, 0.18], 0.27, 3);
  f.s.cyl(0.05, 0.05, 0.9, [0.36, 0.42, -0.34], WOOD, { rot: [0.35, 0, 0.3], segments: 5 });
  if (f.r(5) < 0.7) lobsterBasket(f, 0.05, -0.55, 0.9);
}

/** A stone trough with water and a bucket. */
export function trough(f: HarbourFrame): void {
  const { s, far } = f;
  for (const z of [-0.26, 0.26]) s.box(1.5, 0.5, 0.12, [0, 0.27, z], STONE);
  for (const x of [-0.7, 0.7]) s.box(0.12, 0.5, 0.4, [x, 0.27, 0], STONE_DARK);
  s.box(1.3, 0.03, 0.42, [0, 0.42, 0], 0x6fa9b8, { noAo: true });
  if (far) return;
  s.box(1.62, 0.07, 0.14, [0, 0.54, 0.27], 0xc4beb0, { noAo: true });
  s.box(1.62, 0.07, 0.14, [0, 0.54, -0.27], 0xc4beb0, { noAo: true });
  s.cyl(0.05, 0.06, 1.15, [0.55, 0.57, -0.42], WOOD_DARK, { segments: 6 });
  s.bar([0.55, 1.0, -0.42], [0.55, 0.92, -0.12], 0.03, IRON, { noAo: true });
  s.lathe(
    [
      [0.13, 0],
      [0.18, 0.28],
      [0.15, 0.28],
      [0.14, 0.2],
    ],
    [-0.98, 0, 0.22],
    WOOD,
    { segments: 9 },
  );
}

/** Bunting across a street: a sagging line with small triangles in the colours of the port. */
export function pennants(f: HarbourFrame): void {
  const { s, w, h, far } = f;
  const sag = Math.min(0.9, w * 0.075);
  const rope = (t: number): Point => [(t - 0.5) * w, h - Math.sin(t * Math.PI) * sag, 0];
  const pieces = far ? 4 : 10;
  for (let i = 0; i < pieces; i++)
    s.bar(rope(i / pieces), rope((i + 1) / pieces), 0.016, ROPE, { noAo: true }, 3);
  const count = Math.round(w / (far ? 0.9 : 0.52));
  const tones = [CLOTH_TINTS[0], 0xf0e6cf, 0x3f86c4, 0xe0a63a, 0xf0e6cf, 0x4d9a72] as const;
  for (let i = 0; i < count; i++) {
    const t = (i + 0.5) / count;
    const [x, y] = rope(t);
    const half = far ? 0.24 : 0.17;
    const drop = far ? 0.5 : 0.42;
    const motion: TownMotion = {
      kind: 'wave',
      amount: (_x, py) => Math.max(0, y - py) * 0.55,
      speed: 2.4,
      phase: townHash(f.prop, 560 + i) * 6.28,
      pivot: [x, y, 0],
      axis: [0, 0, 1],
    };
    s.patch(
      1,
      far ? 1 : 2,
      (u, v) => [x + (u - 0.5) * 2 * half * (1 - v * 0.98), y - v * drop, 0],
      () => tones[i % tones.length] ?? 0xf0e6cf,
      { motion, noAo: true },
    );
  }
}

/**
 * A rowing boat upside down on trestles, its bottom freshly painted in one colour. The gunwale lies in the trestles (their
 * legs reach above it on both sides), so hull and wood stay one body from every distance and on `low`.
 */
export function upturnedBoat(f: HarbourFrame): void {
  const { s, w, d, far } = f;
  const paintOf = f.r(1) < 0.5 ? 0x3c6a7e : 0x8f4a3a;
  const plankOf = f.r(1) < 0.5 ? 0x376276 : 0x864435;
  const rim = 0.44;
  const half = (t: number) =>
    (w / 2) * Math.min(1, 0.72 + t * 1.1) * (1 - Math.max(0, (t - 0.45) / 0.55) ** 2.2);
  for (const z of [-d * 0.27, d * 0.2]) {
    const q = half(z / d + 0.5) + 0.1;
    s.box(q * 2 + 0.1, 0.13, 0.15, [0, rim - 0.05, z], WOOD);
    for (const side of [-1, 1]) {
      for (const lean of far ? [0] : [-0.26, 0.26])
        s.bar(
          [side * (q + 0.12), 0, z + lean],
          [side * (q - 0.02), rim + 0.14, z],
          0.06,
          WOOD_DARK,
        );
    }
  }
  const columns = far ? 5 : 12;
  const rows = far ? 4 : 10;
  /** Point of the hull: u from the stern to the bow, v around from gunwale to gunwale. */
  const skin = (u: number, v: number): Point => {
    const a = v * Math.PI;
    return [
      Math.cos(a) * half(u),
      rim + Math.max(Math.sin(a), 0) ** 0.7 * 0.62 * (0.75 + 0.25 * (1 - u)),
      (u - 0.5) * d,
    ];
  };
  const coat = (v: number): number => {
    const across = Math.abs(v - 0.5);
    return across > 0.4 ? 0xd9cfb8 : Math.floor(across * 10) % 2 ? plankOf : paintOf;
  };
  s.patch(columns, rows, skin, (_u, v) => coat(v), { noAo: true });
  // The end board has the very outline of the last section: its edges meet the planks all round.
  s.patch(
    rows,
    1,
    (u, v) => {
      const [x, y, z] = skin(0, u);
      return [x, rim + (y - rim) * v, z];
    },
    coat,
    { noAo: true },
  );
  // The dark inside, so nobody looks through the hull, and the shade it throws under itself.
  s.patch(
    1,
    far ? 3 : 8,
    (u, v) => [half(v * 0.97) * 0.97 * (u * 2 - 1), rim + 0.05, (v * 0.97 - 0.5) * d],
    () => 0x2a211a,
    { noAo: true },
  );
  if (far) return;
  // A batten along the edge of the end board and along both gunwales, and the keel that runs over it.
  for (let i = 0; i < rows; i++)
    s.bar(skin(0, i / rows), skin(0, (i + 1) / rows), 0.03, WOOD, { noAo: true }, 4);
  s.bar(skin(0, 0), skin(0, 1), 0.03, WOOD, { noAo: true }, 4);
  for (const v of [0, 1])
    for (let i = 0; i < 6; i++)
      s.bar(skin(i / 6, v), skin((i + 1) / 6, v), 0.03, WOOD, { noAo: true }, 4);
  for (let i = 0; i < 6; i++)
    s.bar(skin(i / 6, 0.5), skin((i + 1) / 6, 0.5), 0.045, WOOD_DARK, { noAo: true }, 4);
  s.bar(skin(0, 0.5), [0, rim + 0.02, -d / 2 - 0.03], 0.035, WOOD_DARK, { noAo: true }, 4);
  // The pot of the same paint right below and the brush across it.
  s.lathe(
    [
      [0.12, 0.1],
      [0.2, 0.26],
      [0.17, 0.4],
      [0.13, 0.36],
    ],
    [w * 0.95, 0, -d * 0.12],
    IRON,
    { segments: 9 },
  );
  s.cyl(0.15, 0.15, 0.02, [w * 0.95, 0.385, -d * 0.12], paintOf, { segments: 9, noAo: true });
  s.bar([w * 0.8, 0.42, -d * 0.16], [w * 1.15, 0.5, -d * 0.04], 0.02, WOOD, { noAo: true });
}
