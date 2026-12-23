/**
 * M6.3 (docs/modules/client-town-life.md): the bulky goods that make working places out of the quay and
 * the yards: covered cargo, split firewood, painted buoys and a shipwright's timber. Builders like those of
 * `harbour-props.ts`: local space, +z = front, base at y = 0.
 */
import { ropeCoil, type HarbourFrame } from './harbour-props';
import { CLOTH_TINTS } from './town-palette';

const WOOD = 0x9a7146;
const WOOD_LIGHT = 0xb98f5c;
const WOOD_DARK = 0x5f4229;
const ROPE = 0xc2a878;
const IRON = 0x2f343a;

/** Bales and chests on a pallet under a lashed tarpaulin. */
export function cargoStack(f: HarbourFrame): void {
  const { s, far } = f;
  const cover =
    [0x6f7f72, 0x8a7f66, CLOTH_TINTS[1] ?? 0x2f5f86][Math.floor(f.r(1) * 3)] ?? 0x6f7f72;
  for (const z of [-0.5, 0, 0.5]) s.box(2.3, 0.1, 0.16, [0, 0.06, z], WOOD_DARK);
  s.box(2.3, 0.05, 1.3, [0, 0.135, 0], WOOD);
  s.box(1.0, 0.62, 1.1, [-0.56, 0.47, 0], WOOD_LIGHT);
  s.box(1.0, 0.62, 1.1, [0.54, 0.47, 0.02], WOOD);
  // The tarpaulin sags between the two heaps and hangs over the edges in folds.
  const lift = 0.32 + 0.2 * f.r(2);
  s.patch(
    far ? 4 : 14,
    far ? 4 : 10,
    (u, v) => {
      const [x, z] = [(u - 0.5) * 2, (v - 0.5) * 2];
      const edge = Math.max(Math.abs(x) ** 5, Math.abs(z) ** 5);
      const heap = Math.exp(-((x + 0.45) ** 2) * 6) * lift + Math.exp(-((x - 0.5) ** 2) * 8) * 0.2;
      const fold = Math.sin(x * 17 + z * 3) * Math.sin(z * 13) * 0.035 * edge;
      return [
        x * (1.14 + 0.07 * edge),
        0.82 + heap * (1 - z * z * 0.6) - edge * 0.5 + fold,
        z * (0.62 + 0.08 * edge + 0.03 * Math.sin(x * 9)),
      ];
    },
    (u, v) => (Math.floor(u * 3.99) % 2 === Math.floor(v * 1.99) % 2 ? cover : shadeOf(cover, 0.9)),
    { noAo: true },
  );
  if (far) return;
  for (const x of [-0.56, 0.54]) {
    s.bar([x, 0.14, 0.72], [x * 1.02, 0.82, 0.64], 0.022, ROPE, { noAo: true }, 3);
    s.bar([x, 0.14, -0.72], [x * 1.02, 0.82, -0.64], 0.022, ROPE, { noAo: true }, 3);
  }
  // One barrel and a sack did not fit under it.
  s.lathe(
    [
      [0.25, 0],
      [0.31, 0.28],
      [0.31, 0.5],
      [0.25, 0.78],
      [0, 0.76],
    ],
    [1.62, 0, -0.2],
    0x86633f,
    { segments: 9 },
  );
  for (const y of [0.13, 0.64])
    s.cyl(0.29, 0.29, 0.05, [1.62, y, -0.2], IRON, { segments: 9, open: true });
  s.blob([0.3, 0.24, 0.4], [1.5, 0.22, 0.5], 0xb9a075, { detail: 1, lumpy: 0.08 });
  ropeCoil(f, [-1.55, 0, 0.3], 0.27, 3);
}

/** Split logs between two posts, their pale ends to the front, a chopping block with an axe. */
export function firewood(f: HarbourFrame): void {
  const { s, far } = f;
  for (const x of [-1, 1]) s.box(0.09, 1.16, 0.09, [x * 1.06, 0.58, 0.1], WOOD_DARK);
  const rows = far ? 1 : 6;
  if (far) {
    s.box(2.0, 0.95, 0.5, [0, 0.52, 0], 0x7d5f42);
    s.box(1.9, 0.85, 0.02, [0, 0.52, 0.26], 0xc9a374, { noAo: true });
    return;
  }
  for (let row = 0; row < rows; row++) {
    const count = 12 - (row % 2);
    for (let i = 0; i < count; i++) {
      const n = row * 13 + i;
      const r = 0.078 * (0.86 + 0.28 * f.r(100 + n));
      const x = (i - (count - 1) / 2) * 0.17;
      const y = 0.1 + row * 0.155 + 0.015 * f.r(200 + n);
      const length = 0.5 + 0.09 * f.r(300 + n);
      const at = [x, y, 0.02 * f.r(400 + n)] as const;
      const turn = f.r(500 + n) * 6;
      s.cyl(r, r, length, at, 0x6b5039, {
        rot: [Math.PI / 2, 0, turn],
        segments: 5,
        open: true,
        noAo: row > 2,
      });
      // The pale cut end: a flat cone, half the triangles of a disc with its back.
      s.cyl(
        r * 0.98,
        0.001,
        0.012,
        [x, y, at[2] + length / 2],
        f.r(n) < 0.5 ? 0xd2ab78 : 0xbf9561,
        { rot: [-Math.PI / 2, 0, turn], segments: 5, open: true, noAo: row > 2 },
      );
    }
  }
  s.box(2.3, 0.05, 0.62, [0, 1.1, 0], WOOD, { rot: [0.12, 0, 0], noAo: true });
  s.cyl(0.21, 0.24, 0.42, [0.5, 0.21, 0.78], 0x6b5039, { segments: 9 });
  s.bar([0.5, 0.42, 0.78], [0.2, 0.86, 0.9], 0.022, WOOD_LIGHT, { noAo: true });
  s.box(0.05, 0.12, 0.2, [0.5, 0.46, 0.78], 0x8a929a, { rot: [0, -0.4, 0.5], noAo: true });
}

/** Painted wooden buoys, a sea mark on its side and coils of cable. */
export function buoys(f: HarbourFrame): void {
  const { s, far } = f;
  const paints = [0xc2502f, 0xe9e1cd, 0xd9a33a, 0x2f6d8c] as const;
  const buoy = (x: number, z: number, k: number, lean: number, n: number) => {
    const base = paints[n % 4] ?? paints[0];
    const band = paints[(n + 1) % 4] ?? paints[1];
    s.lathe(
      [
        [0.04, 0],
        [0.24 * k, 0.16 * k],
        [0.3 * k, 0.36 * k],
        [0.24 * k, 0.6 * k],
        [0.07 * k, 0.9 * k],
        [0.05 * k, 1.12 * k],
        [0, 1.13 * k],
      ],
      [x, lean ? 0.27 * k : 0, z],
      (_x, y) => (y > 0.3 * k && y < 0.62 * k ? band : base),
      { segments: far ? 6 : 11, rot: [lean, 0, lean * 0.3] },
    );
  };
  buoy(-0.42, -0.1, 1, 0, Math.floor(f.r(1) * 4));
  buoy(0.24, -0.22, 0.86, 0, Math.floor(f.r(2) * 4));
  if (far) return;
  buoy(0.62, 0.3, 0.8, 1.35, Math.floor(f.r(3) * 4));
  ropeCoil(f, [-0.2, 0, 0.46], 0.3, 4);
  s.bar([-0.42, 1.06, -0.1], [-0.2, 0.2, 0.42], 0.018, ROPE, { noAo: true }, 3);
}

/** A mooring buoy with a mast and a flag, the cork floats of a net trailing from it. Rides the water. */
export function mooringBuoys(f: HarbourFrame): void {
  const { s, d, far } = f;
  const tone = f.r(1) < 0.5 ? 0xc2502f : 0xd9a33a;
  s.lathe(
    [
      [0.2, -0.35],
      [0.52, 0.02],
      [0.5, 0.3],
      [0.24, 0.5],
      [0.1, 0.56],
      [0, 0.57],
    ],
    [0, 0, -d * 0.4],
    (_x, y) => (y > 0.2 && y < 0.45 ? 0xe9e1cd : tone),
    { segments: far ? 6 : 12, noAo: true },
  );
  s.bar([0, 0.5, -d * 0.4], [0.05, 1.7, -d * 0.4], 0.03, WOOD_DARK, { noAo: true });
  s.plate(
    [
      [0, 0],
      [0, 0.34],
      [0.5, 0.17],
    ],
    0.02,
    [0.06, 1.3, -d * 0.4],
    0xe9e1cd,
    { noAo: true, rot: [0, 0.6, 0] },
  );
  const count = far ? 5 : 15;
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1);
    s.blob(
      [0.12, 0.09, 0.12],
      [Math.sin(t * 4.4) * 0.85, 0.05, -d * 0.4 + 0.7 + t * d * 1.05],
      i % 4 === 0 ? tone : 0xd8c39a,
      { noAo: true, detail: far ? -1 : 0 },
    );
  }
}

/** A shipwright's corner: planks on trestles, bent ribs of a new boat, shavings and an adze. */
export function shipTimber(f: HarbourFrame): void {
  const { s, far } = f;
  for (const x of [-0.8, 0.8]) {
    s.box(0.12, 0.1, 1.0, [x, 0.56, 0], WOOD_DARK);
    for (const z of [-1, 1]) s.bar([x - 0.16, 0, z * 0.5], [x, 0.55, z * 0.38], 0.04, WOOD_DARK);
    for (const z of [-1, 1]) s.bar([x + 0.16, 0, z * 0.5], [x, 0.55, z * 0.38], 0.04, WOOD_DARK);
  }
  for (let i = 0; i < (far ? 2 : 5); i++)
    s.box(
      2.9 - 0.3 * f.r(10 + i),
      0.055,
      far ? 0.4 : 0.17,
      [
        0.12 * (f.r(20 + i) - 0.5),
        0.64 + 0.058 * (i > 2 ? 1 : 0),
        far ? (i - 0.5) * 0.42 : -0.34 + (i % 3) * 0.24,
      ],
      i % 2 ? WOOD_LIGHT : 0xc79c67,
      { noAo: true },
    );
  if (far) return;
  // Ribs lean in a row: half hoops of oak.
  for (let i = 0; i < 4; i++) {
    const z = -0.95 - i * 0.12;
    const arc = (t: number): readonly [number, number, number] => {
      const a = (t - 0.5) * 2.5;
      return [
        Math.sin(a) * 0.95 - 0.1 * i,
        1.02 - Math.cos(a) * 0.98 + 0.02,
        z + 0.24 * Math.cos(a),
      ];
    };
    for (let k = 0; k < 7; k++) s.bar(arc(k / 7), arc((k + 1) / 7), 0.05, WOOD);
  }
  for (let i = 0; i < 16; i++) {
    const a = i * 2.4;
    const q = 0.25 + 0.5 * f.r(40 + i);
    s.box(0.1, 0.012, 0.04, [Math.sin(a) * q, 0.05, 0.62 + Math.cos(a) * q * 0.5], 0xe0c090, {
      rot: [0, a, 0.3],
      noAo: true,
    });
  }
  s.bar([1.05, 0.02, 0.66], [0.98, 0.78, 0.46], 0.02, WOOD_LIGHT);
  s.box(0.05, 0.05, 0.22, [0.98, 0.78, 0.46], IRON, { noAo: true });
}

const shadeOf = (hex: number, k: number): number =>
  (Math.round(((hex >> 16) & 255) * k) << 16) |
  (Math.round(((hex >> 8) & 255) * k) << 8) |
  Math.round((hex & 255) * k);
