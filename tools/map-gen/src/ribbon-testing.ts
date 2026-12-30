/**
 * The glen of Bílá stužka as it was up to release 20261230.0730, when its pool still lay ten metres before the cliff. Whoever holds the map
 * to that or an older release puts it back with these and so proves that the new pool changed nothing else (./ribbon-pool.test.ts).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { inflateSync } from 'node:zlib';
import type { Canvas } from './canvas';
import { HEIGHT_SAMPLES, HEIGHT_SPACING_M } from './height-grid';
import type { Rect } from './layout';

const file = resolve(import.meta.dirname, 'fixtures/ribbon-before-pool.json');
const old = JSON.parse(readFileSync(file, 'utf8')) as {
  rect: Rect;
  /** One byte a cell of `rect`, row by row: before the castle was built there, and of the finished map. */
  ground: string;
  blocked: string;
  finished: string;
  /** Samples of `rect` before the castle, as in the PNG: centimetres over −100 m. */
  heights: number[];
};
export const RIBBON_LAND = old.rect;
const cells = (layer: string) => inflateSync(Buffer.from(layer, 'base64'));

/** Puts the old glen back into copies of the cells: `finished` = with the castle (its ground is the same), otherwise as before it. */
export function putGlenBack(
  canvas: Canvas,
  { ground, blocked }: { ground?: Uint8Array; blocked: Uint8Array },
  finished = false,
): void {
  const [was, closed] = [cells(old.ground), cells(finished ? old.finished : old.blocked)];
  let k = 0;
  canvas.forRect(old.rect, (index) => {
    if (ground) ground[index] = was[k]!;
    blocked[index] = closed[k++]!;
  });
}

/** The heights of the glen before the castle, by the index of the sample. */
export function glenHeights(): Map<number, number> {
  const { x0, z0, x1, z1 } = old.rect;
  const out = new Map<number, number>();
  let k = 0;
  for (let z = z0; z < z1 + HEIGHT_SPACING_M; z += HEIGHT_SPACING_M)
    for (let x = x0; x <= x1; x += HEIGHT_SPACING_M)
      if (k < old.heights.length)
        out.set((z / HEIGHT_SPACING_M) * HEIGHT_SAMPLES + x / HEIGHT_SPACING_M, old.heights[k++]!);
  return out;
}
