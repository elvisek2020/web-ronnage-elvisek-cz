/**
 * The writing of the effects: sixteen own signs (a stave with branches, like the marks on the gauges of life and mana) as a
 * distance field, made here once. Red 128 = the edge of a stroke, more is inside.
 */
import { DataTexture, LinearFilter, RedFormat, UnsignedByteType } from 'three';

type Stroke = readonly [x0: number, y0: number, x1: number, y1: number];

/** Signs a side of the atlas, and pixels of one. */
export const RUNE_SIDE = 4;
const CELL_PX = 40;
/** Half of a stroke, and how far from it the field still tells the distance (shares of a sign). */
const STROKE = 0.05;
const REACH = 0.16;

const STAVE: Stroke = [0.5, 0.1, 0.5, 0.9];
const RUNES: readonly (readonly Stroke[])[] = [
  [STAVE, [0.5, 0.86, 0.78, 0.66], [0.5, 0.6, 0.78, 0.4]],
  [STAVE, [0.5, 0.5, 0.8, 0.8], [0.5, 0.5, 0.2, 0.8]],
  [STAVE, [0.5, 0.88, 0.78, 0.7], [0.78, 0.7, 0.5, 0.52]],
  [
    [0.3, 0.1, 0.3, 0.9],
    [0.7, 0.1, 0.7, 0.9],
    [0.3, 0.62, 0.7, 0.38],
  ],
  [STAVE, [0.24, 0.66, 0.5, 0.5], [0.5, 0.5, 0.76, 0.34]],
  [STAVE, [0.5, 0.1, 0.22, 0.38], [0.5, 0.1, 0.78, 0.38]],
  [
    [0.28, 0.1, 0.28, 0.9],
    [0.28, 0.9, 0.72, 0.62],
    [0.72, 0.62, 0.28, 0.44],
    [0.28, 0.44, 0.72, 0.1],
  ],
  [
    [0.5, 0.9, 0.76, 0.5],
    [0.76, 0.5, 0.5, 0.1],
    [0.5, 0.1, 0.24, 0.5],
    [0.24, 0.5, 0.5, 0.9],
  ],
  [STAVE, [0.5, 0.82, 0.24, 0.62], [0.5, 0.38, 0.76, 0.18]],
  [
    [0.28, 0.1, 0.72, 0.9],
    [0.72, 0.1, 0.28, 0.9],
    [0.18, 0.5, 0.82, 0.5],
  ],
  [
    [0.32, 0.1, 0.32, 0.9],
    [0.32, 0.9, 0.72, 0.72],
    [0.72, 0.72, 0.72, 0.1],
  ],
  [STAVE, [0.26, 0.9, 0.74, 0.9], [0.3, 0.32, 0.7, 0.32]],
  [
    [0.3, 0.88, 0.7, 0.6],
    [0.7, 0.6, 0.3, 0.4],
    [0.3, 0.4, 0.7, 0.12],
  ],
  [
    STAVE,
    [0.5, 0.7, 0.74, 0.56],
    [0.74, 0.56, 0.5, 0.42],
    [0.5, 0.42, 0.26, 0.56],
    [0.26, 0.56, 0.5, 0.7],
  ],
  [
    [0.26, 0.1, 0.5, 0.9],
    [0.5, 0.9, 0.74, 0.1],
    [0.38, 0.44, 0.62, 0.44],
  ],
  [STAVE, [0.5, 0.9, 0.26, 0.7], [0.5, 0.66, 0.26, 0.46], [0.5, 0.3, 0.76, 0.5]],
];

function distanceTo([x0, y0, x1, y1]: Stroke, x: number, y: number): number {
  const [dx, dy] = [x1 - x0, y1 - y0];
  const t = Math.min(1, Math.max(0, ((x - x0) * dx + (y - y0) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(x - x0 - t * dx, y - y0 - t * dy);
}

/** One byte a pixel, `RUNE_SIDE` × `RUNE_SIDE` signs. Pure. */
export function runeField(): Uint8Array {
  const side = RUNE_SIDE * CELL_PX;
  const data = new Uint8Array(side * side);
  RUNES.forEach((strokes, index) => {
    const [left, bottom] = [(index % RUNE_SIDE) * CELL_PX, Math.floor(index / RUNE_SIDE) * CELL_PX];
    for (let j = 0; j < CELL_PX; j += 1) {
      for (let i = 0; i < CELL_PX; i += 1) {
        const [x, y] = [(i + 0.5) / CELL_PX, (j + 0.5) / CELL_PX];
        const metres = Math.min(...strokes.map((stroke) => distanceTo(stroke, x, y))) - STROKE;
        const share = Math.min(1, Math.max(0, 0.5 - metres / (2 * REACH)));
        data[(bottom + j) * side + left + i] = Math.round(share * 255);
      }
    }
  });
  return data;
}

export function createRuneTexture(): DataTexture {
  const side = RUNE_SIDE * CELL_PX;
  const texture = new DataTexture(runeField(), side, side, RedFormat, UnsignedByteType);
  texture.name = 'fx:runes';
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearFilter;
  // Rows of bytes, not of words.
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  return texture;
}
