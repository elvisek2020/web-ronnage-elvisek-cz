/**
 * The noise of the ground as a small texture (docs/modules/client-render-world.md „Šum země“). The shader worked out four hashes for every tap, and
 * a point of a meadow takes some fourteen taps: with the texture each is one read. It holds the very numbers of `wHash`, so everything
 * whose cells are `ZONE / NOISE_CELLS` metres or larger lies where it always did; finer grain repeats after `NOISE_CELLS` cells, which nobody can see.
 */
import {
  DataTexture,
  LinearFilter,
  RedFormat,
  RepeatWrapping,
  UnsignedByteType,
  type Texture,
} from 'three';

/** Cells along an edge. */
export const NOISE_CELLS = 1024;
/** So many of them lie below zero: the rock around the zone is outside of the map. */
export const NOISE_CELLS_BELOW = 128;

const { fround } = Math;
const fract = (value: number) => fround(value - Math.floor(value));

/**
 * `wHash` of `shader-chunks.ts` with the precision of the card. A few cells in ten thousand land right where `fract` jumps from 1 to 0, and there the
 * last bit decides: the sum is rounded the way Apple's cards do it (each product added in one step), so no meadow changes its colour.
 */
export function noiseHash(x: number, z: number): number {
  const a = fract(fround(x * fround(0.1031)));
  const b = fract(fround(z * fround(0.1031)));
  const shift = fround(33.33);
  const [ya, za] = [fround(b + shift), fround(a + shift)];
  const sum = fround(a * za + fround(b * za + fround(a * ya)));
  return fract(fround(fround(fround(a + sum) + fround(b + sum)) * fround(a + sum)));
}

/** One byte per cell. */
export function noiseCells(): Uint8Array<ArrayBuffer> {
  const cells = new Uint8Array(NOISE_CELLS ** 2);
  const cellAt = (i: number) => (i < NOISE_CELLS - NOISE_CELLS_BELOW ? i : i - NOISE_CELLS);
  for (let i = 0; i < cells.length; i++)
    cells[i] = Math.round(
      noiseHash(cellAt(i % NOISE_CELLS), cellAt(Math.floor(i / NOISE_CELLS))) * 255,
    );
  return cells;
}

let shared: DataTexture | null = null;

/** The one of the page; it is never freed. */
export function noiseTexture(): Texture {
  if (shared) return shared;
  shared = new DataTexture(noiseCells(), NOISE_CELLS, NOISE_CELLS, RedFormat, UnsignedByteType);
  shared.wrapS = shared.wrapT = RepeatWrapping;
  shared.minFilter = shared.magFilter = LinearFilter;
  shared.needsUpdate = true;
  return shared;
}
