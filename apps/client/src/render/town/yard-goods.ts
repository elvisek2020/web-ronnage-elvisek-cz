/**
 * M6.3 (docs/modules/client-town-life.md): the big things of the square and the quay: a table under the
 * arbour of the inn, the town's notice board, a pyramid of barrels with sacks, sawn timber in a stack.
 * They block the way (`tools/map-gen/src/south-goods.ts`), so every preset draws them.
 * Builders like those of `harbour-props.ts`: local space, +z = front, base at y = 0.
 */
import { ropeCoil, type HarbourFrame } from './harbour-props';
import type { Point } from './prop-sink';
import { townHash } from './town-models';

const WOOD = 0x9a7146;
const WOOD_LIGHT = 0xb98f5c;
const WOOD_DARK = 0x5f4229;
const IRON = 0x2f343a;
const LEAVES = [0x35592c, 0x4f7a34, 0x5f8a3b, 0x78a045] as const;
const PAPER = [0xefe4c8, 0xe6d6b0, 0xf4eddc] as const;

const leafOf = (f: HarbourFrame, x: number, y: number, z: number): number =>
  LEAVES[
    Math.floor(townHash({ x: f.prop.x + x * 2.3 + y, z: f.prop.z + z * 2.1 }, 11) * LEAVES.length)
  ] ?? LEAVES[1];

/** A long table with two benches under an arbour of vines; jugs, a loaf and a lantern on it. */
export function innTable(f: HarbourFrame): void {
  const { s, w, d, h, far } = f;
  const [hx, hz] = [w / 2 - 0.12, d / 2 - 0.12];
  const top = h - 0.32;
  for (const x of [-hx, hx])
    for (const z of [-hz, hz]) {
      s.box(0.13, top, 0.13, [x, top / 2, z], WOOD_DARK);
      if (far) continue;
      const lean = Math.sign(x);
      s.bar([x, top - 0.62, z], [x - lean * 0.6, top + 0.02, z], 0.045, WOOD_DARK, { noAo: true });
    }
  for (const z of [-hz, hz]) s.box(w + 0.3, 0.13, 0.13, [0, top + 0.05, z], WOOD);
  const laths = far ? 3 : 7;
  for (let i = 0; i < laths; i++) {
    const x = -hx + (2 * hx * i) / (laths - 1);
    s.box(0.07, 0.08, d + 0.35, [x, top + 0.15, 0], WOOD_LIGHT, { noAo: true });
  }
  // The vine: a ragged roof of leaves, grapes of light between them, tails hanging over the edge.
  const clumps = far ? 9 : 30;
  for (let i = 0; i < clumps; i++) {
    const edge = i % 3 === 0;
    const x = (f.r(100 + i) - 0.5) * (w + 0.1);
    const z = edge ? (i % 2 ? 1 : -1) * (hz + 0.12) : (f.r(200 + i) - 0.5) * d;
    const k = (far ? 0.52 : 0.3) * (0.75 + 0.6 * f.r(300 + i));
    s.blob(
      [k * 1.25, k * (edge ? 0.75 : 0.45), k],
      [x, top + (edge ? 0.08 : 0.26), z],
      (px, py, pz) => leafOf(f, px, py, pz),
      {
        lumpy: 0.3,
        rot: [f.r(400 + i) * 2, f.r(500 + i) * 6, 0],
        noAo: true,
        detail: far ? -1 : 0,
      },
    );
  }
  for (const x of far ? [-hx] : [-hx, hx]) {
    const z = x < 0 ? -hz : hz;
    for (let i = 0; i < (far ? 2 : 6); i++) {
      const y = 0.25 + (i / (far ? 2 : 6)) * top;
      const a = i * 2.2;
      s.blob(
        [0.2, far ? 0.6 : 0.24, 0.2],
        [x + Math.sin(a) * 0.08, y, z + Math.cos(a) * 0.08],
        (px, py, pz) => leafOf(f, px, py, pz),
        { lumpy: 0.3, noAo: true },
      );
    }
  }
  // Table and benches.
  const tw = w - 0.9;
  s.box(tw, 0.07, 0.78, [0, 0.76, 0], WOOD_LIGHT, { noAo: true });
  for (const z of [-0.78, 0.78]) s.box(tw, 0.07, 0.3, [0, 0.45, z], WOOD);
  for (const x of [-tw * 0.38, tw * 0.38]) {
    s.box(0.1, 0.74, 0.55, [x, 0.37, 0], WOOD_DARK);
    if (far) continue;
    for (const z of [-0.78, 0.78]) s.box(0.09, 0.42, 0.26, [x, 0.21, z], WOOD_DARK);
  }
  if (far) return;
  for (let i = 0; i < 4; i++) {
    const x = (i - 1.5) * (tw / 4.4);
    const z = i % 2 ? 0.2 : -0.18;
    s.lathe(
      [
        [0.055, 0],
        [0.075, 0.08],
        [0.06, 0.17],
        [0.045, 0.16],
      ],
      [x, 0.795, z],
      i % 2 ? 0x9b5f3f : 0xb9a075,
      { segments: 7, noAo: true },
    );
  }
  s.blob([0.17, 0.08, 0.1], [0.1, 0.85, 0.02], 0xc98d4b, { noAo: true, detail: 1 });
  s.cyl(0.14, 0.12, 0.03, [-tw * 0.3, 0.81, 0.05], 0xd8cbb0, { segments: 9, noAo: true });
  s.blob([0.08, 0.05, 0.08], [-tw * 0.3, 0.85, 0.05], 0xe0b45a, { noAo: true });
  // The lantern over the table.
  s.bar([0, top + 0.1, 0], [0, top - 0.32, 0], 0.012, IRON, { noAo: true }, 3);
  s.cyl(0.03, 0.12, 0.09, [0, top - 0.36, 0], IRON, { segments: 6, noAo: true });
  s.cyl(0.095, 0.075, 0.19, [0, top - 0.5, 0], 0xffd48a, {
    segments: 6,
    open: true,
    glow: 3.2,
    noAo: true,
  });
  s.cyl(0.085, 0.085, 0.03, [0, top - 0.61, 0], IRON, { segments: 6, noAo: true });
}

/** The notice board of the town: a roofed frame with sheets of paper, a seal on the biggest. */
export function noticeBoard(f: HarbourFrame): void {
  const { s, w, far } = f;
  const hx = w / 2 - 0.1;
  for (const x of [-hx, hx]) {
    s.box(0.15, 2.3, 0.15, [x, 1.15, 0], WOOD_DARK);
    if (!far) s.cyl(0.17, 0.22, 0.18, [x, 0.09, 0], 0x8b857a, { segments: 6 });
  }
  s.box(w - 0.25, 1.15, 0.07, [0, 1.42, 0], WOOD);
  s.box(w - 0.1, 0.1, 0.13, [0, 2.0, 0], WOOD_DARK, { noAo: true });
  s.box(w - 0.1, 0.1, 0.13, [0, 0.84, 0], WOOD_DARK, { noAo: true });
  for (const side of [-1, 1])
    s.box(w + 0.35, 0.05, 0.5, [0, 2.36, side * 0.19], 0x776654, {
      rot: [side * 0.62, 0, 0],
      noAo: true,
    });
  s.box(w + 0.4, 0.07, 0.1, [0, 2.5, 0], WOOD_DARK, { noAo: true });
  const sheets = far ? 3 : 9;
  for (let i = 0; i < sheets; i++) {
    const col = i % 5;
    const row = Math.floor(i / 5);
    const x = (col - 2) * (w * 0.165) + (f.r(10 + i) - 0.5) * 0.08 + row * 0.12;
    const y = 1.67 - row * 0.5 + (f.r(30 + i) - 0.5) * 0.1;
    const [sw, sh] = [0.24 + 0.1 * f.r(50 + i), 0.32 + 0.12 * f.r(70 + i)];
    s.box(sw, sh, 0.012, [x, y, 0.045], PAPER[i % PAPER.length] ?? PAPER[0], {
      rot: [0, 0, (f.r(90 + i) - 0.5) * 0.16],
      noAo: true,
      shade: 1.05,
    });
    if (far) continue;
    // Lines of writing, a red seal here and there.
    for (let k = 0; k < 3; k++)
      s.box(sw * 0.66, 0.014, 0.004, [x, y + sh * (0.22 - k * 0.17), 0.054], 0x6b5a48, {
        noAo: true,
      });
    if (i % 3 === 0)
      s.cyl(0.032, 0.032, 0.012, [x + sw * 0.2, y - sh * 0.33, 0.055], 0xa8382f, {
        rot: [Math.PI / 2, 0, 0],
        segments: 6,
        noAo: true,
      });
  }
}

/** Barrels lying in a pyramid between chocks, some standing beside it, sacks leaning on them. */
export function barrelStack(f: HarbourFrame): void {
  const { s, far } = f;
  const r = 0.37;
  const length = 0.98;
  const lying = (x: number, y: number, z: number, n: number) => {
    const wood = [WOOD, 0x86633f, 0xa67c4e][n % 3] ?? WOOD;
    if (far) {
      s.cyl(r * 0.94, r * 0.94, length, [x, y, z], wood, {
        rot: [Math.PI / 2, 0, 0],
        segments: 6,
        noAo: y > 0.6,
      });
      return;
    }
    const profile = [
      [0, 0.04],
      [0.74, 0.04],
      [0.82, 0],
      [1, 0.5],
      [0.82, 1],
      [0.74, 0.96],
      [0, 0.96],
    ].map(([q = 0, t = 0]): [number, number] => [q * r, (t - 0.5) * length]);
    s.lathe(profile, [x, y, z], wood, {
      rot: [Math.PI / 2, 0, 0],
      segments: 9,
      noAo: y > 0.6,
    });
    for (const t of [-0.3, 0.3])
      s.cyl(r * 0.95, r * 0.95, 0.06, [x, y, z + t * length], IRON, {
        rot: [Math.PI / 2, 0, 0],
        segments: 8,
        open: true,
        noAo: true,
      });
  };
  const rows = [4, 3, 2] as const;
  let n = Math.floor(f.r(1) * 3);
  rows.forEach((count, row) => {
    for (let i = 0; i < count; i++)
      lying((i - (count - 1) / 2) * (r * 2.02) - 0.55, r + row * r * 1.74, 0.02 * i, n++);
  });
  for (const side of [-1, 1])
    s.box(0.2, 0.16, 1.1, [side * (r * 3.7) - 0.55 + side * 0.32, 0.08, 0], WOOD_DARK);
  // Upright ones and the sacks at the end of the stack.
  const upright = (x: number, z: number, h: number) => {
    s.lathe(
      [
        [h * 0.29, 0],
        [h * 0.35, h * 0.35],
        [h * 0.35, h * 0.65],
        [h * 0.29, h],
        [0, h * 0.97],
      ],
      [x, 0, z],
      0x8c6a43,
      { segments: far ? 6 : 10 },
    );
    if (far) return;
    for (const t of [0.14, 0.86])
      s.cyl(h * 0.345, h * 0.345, 0.05, [x, h * t, z], IRON, { segments: 10, open: true });
  };
  upright(1.55, -0.3, 0.98);
  upright(2.0, 0.28, 0.88);
  const sacks: readonly Point[] = far
    ? [[1.35, 0.3, 0.55]]
    : [
        [1.3, 0.28, 0.52],
        [1.72, 0.27, 0.92],
        [1.05, 0.27, 0.98],
        [1.42, 0.62, 0.72],
      ];
  sacks.forEach(([x, y, z], i) =>
    s.blob([0.3, far ? 0.4 : 0.25, 0.24], [x, y, z], i % 2 ? 0xb9a075 : 0xa88d63, {
      detail: far || i > 0 ? 0 : 1,
      lumpy: 0.08,
      rot: [0, i * 1.3, 0.1 * i],
      noAo: y > 0.4,
    }),
  );
}

/** Sawn beams and planks for the ships in a stack on bearers, a saw horse and offcuts beside it. */
export function timberStack(f: HarbourFrame): void {
  const { s, w, far } = f;
  const length = w - 0.5;
  for (const x of [-length * 0.36, 0, length * 0.36])
    s.box(0.16, 0.14, 1.5, [x, 0.07, 0], WOOD_DARK);
  const tones = [WOOD_LIGHT, 0xc79c67, WOOD, 0xd2ab78] as const;
  const layers = far ? 2 : 4;
  for (let row = 0; row < layers; row++) {
    const count = far ? 1 : 5 - (row > 2 ? 2 : row > 1 ? 1 : 0);
    const size = far ? 0.44 : 0.235;
    for (let i = 0; i < count; i++) {
      const z = far ? 0 : (i - (count - 1) / 2) * 0.27;
      const shift = (f.r(10 + row * 7 + i) - 0.5) * 0.34;
      s.box(
        length - 0.5 * f.r(40 + row * 7 + i),
        size * 0.94,
        far ? 1.25 - row * 0.35 : 0.245,
        [shift, 0.14 + size * (row + 0.5), z],
        tones[(row + i) % tones.length] ?? WOOD,
        { noAo: row > 1 },
      );
      if (far) continue;
      // Pale cut ends.
      for (const end of [-1, 1])
        if (f.r(70 + row * 7 + i) < 0.6)
          s.box(
            0.012,
            size * 0.8,
            0.2,
            [shift + end * (length / 2 - 0.02), 0.14 + size * (row + 0.5), z],
            0xe0c090,
            {
              noAo: true,
            },
          );
    }
  }
  if (far) return;
  for (const x of [-length * 0.3, length * 0.3]) {
    s.bar([x, 0.1, 0.72], [x, 1.12, 0.3], 0.02, 0xc2a878, { noAo: true }, 3);
    s.bar([x, 0.1, -0.72], [x, 1.12, -0.3], 0.02, 0xc2a878, { noAo: true }, 3);
  }
  // Saw horse with a half cut plank in front.
  for (const x of [-0.45, 0.45])
    for (const z of [-1, 1])
      s.bar([x, 0, 1.35 + z * 0.26], [x, 0.66, 1.35 - z * 0.08], 0.04, WOOD_DARK);
  s.box(1.0, 0.07, 0.08, [0, 0.56, 1.35], WOOD_DARK);
  s.box(2.1, 0.05, 0.24, [0.2, 0.68, 1.35], 0xd2ab78, { noAo: true });
  s.box(0.62, 0.16, 0.012, [0.7, 0.76, 1.35], 0xa9b3ba, { rot: [0, 1.4, 0.35], noAo: true });
  ropeCoil(f, [-length * 0.42, 0, 1.2], 0.3, 4);
  for (let i = 0; i < 10; i++)
    s.box(0.16, 0.05, 0.09, [f.r(120 + i) * 1.8 - 0.7, 0.03, 1.0 + f.r(140 + i) * 0.8], 0xd2ab78, {
      rot: [0, i, 0],
    });
}
