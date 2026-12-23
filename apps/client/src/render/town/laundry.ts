/**
 * M6.3 (docs/modules/client-town-life.md): the washing on the lines across the lanes. Shirts, trousers,
 * sheets and children's smocks with their own outline, hung at uneven heights by wooden pegs and bellied by
 * the wind; every piece sways on its own (`wave`). Local space of the prop: x along the line.
 */
import { townHash } from './town-models';
import type { MapProp } from '@ronnage/content-schema';
import type { Point, PropSink } from './prop-sink';
import type { TownMotion } from './town-animation';

const COLORS = [0xf3eee2, 0xcfdde8, 0xb8564c, 0xdcb763, 0x7598b8, 0x8fa972, 0xeadfcd, 0x9a6f86];
const PEG = 0xb98f5c;

/** Half width of a cloth at the share `v` of its length (0 = on the line). */
type Outline = (v: number) => number;

interface Garment {
  /** Room on the line (m). */
  readonly width: number;
  draw(cloth: Cloth, color: number, hem: number, far: boolean): void;
}

type Cloth = (
  centre: (v: number) => number,
  half: Outline,
  length: number,
  color: (v: number) => number,
  from?: number,
) => void;

const SHIRT: Garment = {
  width: 1.05,
  draw(cloth, color, hem, far) {
    // Yoke, waist and a flared tail; the sleeves hang down and outwards.
    cloth(
      () => 0,
      (v) => 0.27 - 0.05 * Math.sin(Math.min(v * 1.25, 1) * Math.PI) + 0.04 * v,
      0.86,
      (v) => (v > 0.93 ? hem : color),
    );
    for (const side of [-1, 1])
      cloth(
        (v) => side * (0.27 + 0.2 * v),
        (v) => 0.105 - 0.03 * v,
        far ? 0.42 : 0.56,
        (v) => (v > 0.86 ? hem : color),
      );
  },
};

const TROUSERS: Garment = {
  width: 0.72,
  draw(cloth, color, hem) {
    cloth(
      () => 0,
      (v) => 0.23 + 0.03 * v,
      0.3,
      (v) => (v < 0.24 ? hem : color),
    );
    for (const side of [-1, 1])
      cloth(
        (v) => side * (0.135 + 0.05 * v),
        (v) => 0.125 - 0.035 * v,
        0.72,
        () => color,
        0.28,
      );
  },
};

const SHEET: Garment = {
  width: 1.5,
  draw(cloth, color, hem) {
    cloth(
      () => 0,
      (v) => 0.66 - 0.03 * Math.sin(v * Math.PI),
      1.12,
      (v) => (v > 0.82 && v < 0.92 ? hem : color),
    );
  },
};

const SMOCK: Garment = {
  width: 0.78,
  draw(cloth, color, hem, far) {
    cloth(
      () => 0,
      (v) => 0.15 + 0.2 * v ** 0.8,
      0.62,
      (v) => (v > 0.86 ? hem : color),
    );
    for (const side of far ? [] : [-1, 1])
      cloth(
        (v) => side * (0.16 + 0.12 * v),
        (v) => 0.075 - 0.01 * v,
        0.24,
        () => color,
      );
  },
};

const WARDROBE: readonly Garment[] = [SHEET, SHIRT, TROUSERS, SHIRT, SMOCK, SHEET, TROUSERS];

/** Hangs garments on `rope` (t 0–1 → point) over `span` metres. */
export function laundry(
  s: PropSink,
  prop: MapProp,
  rope: (t: number) => Point,
  span: number,
  far: boolean,
): void {
  const roll = (salt: number) => townHash(prop, salt);
  let x = -span / 2 + 0.55;
  for (let i = 0; i < 12; i++) {
    const garment = WARDROBE[(Math.floor(roll(500) * WARDROBE.length) + i) % WARDROBE.length];
    if (!garment || x + garment.width > span / 2 - 0.3) break;
    const at = x + garment.width / 2;
    x += garment.width + 0.12 + 0.3 * roll(520 + i);
    const color = COLORS[Math.floor(roll(540 + i) * COLORS.length)] ?? 0xf3eee2;
    // White linen has a coloured band, coloured cloth a pale hem.
    const hem = i % 2 ? 0xe8e0cf : 0xa9b9c4;
    const top = rope(at / span + 0.5)[1];
    const [turn, belly] = [(roll(560 + i) - 0.5) * 0.5, 0.07 + 0.09 * roll(580 + i)];
    const drop = 0.05 * roll(600 + i);
    const motion: TownMotion = {
      kind: 'wave',
      amount: (_x, y) => Math.max(0, top - y) * 0.2,
      speed: 1.5 + 0.5 * roll(620 + i),
      phase: roll(640 + i) * 6.28,
      pivot: [at, top, 0],
      axis: [0, 0, 1],
    };
    const cloth: Cloth = (centre, half, length, paint, from = 0) => {
      s.patch(
        far ? 1 : 4,
        far ? 2 : 5,
        (u, v) => {
          const q = (u - 0.5) * 2 * half(v);
          const down = from + v * length;
          // Folds run down from the pegs; the lower edge blows out and one corner lags behind.
          const fold = Math.sin(q * 11 + roll(560 + i) * 6) * 0.025 * (0.3 + v);
          const z = belly * Math.sin(Math.min(down, 1.1) * 1.9) + q * turn * down + fold;
          const sag = 0.025 * Math.sin(u * Math.PI) * (1 - v) + 0.03 * Math.sin(u * 5) * v;
          return [at + centre(v) + q, top - drop - down - sag, z];
        },
        (_u, v) => paint(v),
        { motion, noAo: true, shade: 1.12 },
      );
    };
    garment.draw(cloth, color, hem, far);
    if (far) continue;
    for (const side of [-0.36, 0.36])
      s.box(0.03, 0.1, 0.03, [at + side * garment.width * 0.62, top - 0.01, 0], PEG, {
        noAo: true,
      });
  }
}
