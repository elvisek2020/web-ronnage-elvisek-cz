/** Shared by the walkability audits (./south-solid.test.ts, ./north-solid.test.ts): what stands on the land. */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { inflateSync } from 'node:zlib';
import type { ScatterInstance } from '@ronnage/shared';
import { COLS, ROWS, type Canvas } from './canvas';
import { CHANGED_LAND } from './rim-hills';
import { scatterFootprint, type PropSpec } from './world';

/** Props without a collision of their own (docs/maps.md). */
const PASSABLE = new Set([
  'reeds',
  'bush',
  'lamp_post',
  'signpost',
  'waterfall',
  'boat',
  'clothes_line',
]);
/** Models whose footprint is not the 3.2 m of a prop without a size (width × depth at scale 1). */
const SIZES: Partial<Record<PropSpec['model'], readonly [number, number]>> = {
  tree_giant: [8, 8],
  ruin_arch: [7.2, 3.2],
  fortress_tower: [6, 6],
};

/** The four cells of the old lamp on the top of Černá Hláska (R3, ./watch-top): what stood there before it is open again without them. */
export function lampCells(canvas: Canvas, watchTop: readonly PropSpec[]): number[] {
  const cells: number[] = [];
  for (const { model, x, z } of watchTop)
    if (model === 'lamp_post') canvas.forCircle(x, z, 0.5, (index) => cells.push(index));
  return cells;
}

/** Everything that stands on the land, grown by the edge of a cell: 1 = one sees why it is closed. */
export function standingCells(
  canvas: Canvas,
  scatter: readonly ScatterInstance[],
  props: readonly PropSpec[],
): Uint8Array {
  const stands = new Uint8Array(canvas.blocked.length);
  for (const tree of scatter) for (const index of scatterFootprint(canvas, tree)) stands[index] = 1;
  for (const prop of props) {
    if (PASSABLE.has(prop.model) && prop.style !== 'boat_upturned') continue;
    const scale = prop.scale ?? 1;
    const [width, depth] = SIZES[prop.model] ?? [3.2, 3.2];
    const w = (prop.width ?? width * scale) / 2 + 0.85;
    const d = (prop.depth ?? depth * scale) / 2 + 0.85;
    const turn = (-(prop.rotationDeg ?? 0) * Math.PI) / 180;
    const reach = Math.hypot(w, d);
    canvas.forRect(
      { x0: prop.x - reach, z0: prop.z - reach, x1: prop.x + reach, z1: prop.z + reach },
      (index, x, z) => {
        const [dx, dz] = [x - prop.x, z - prop.z];
        const u = dx * Math.cos(turn) - dz * Math.sin(turn);
        const v = dx * Math.sin(turn) + dz * Math.cos(turn);
        if (Math.abs(u) <= w && Math.abs(v) <= d) stands[index] = 1;
      },
    );
  }
  return stands;
}

/** True where the hills of ./rim-hills and the bays of the outer mountains changed the land after release 20261226.1030. */
export const inChangedLand = (x: number, z: number): boolean =>
  CHANGED_LAND.some((r) => x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1);

/** The collision of the old land (z < 1024 m) in that release, one byte a cell. */
export function blockedBeforeRimHills(): Uint8Array {
  const file = resolve(import.meta.dirname, 'fixtures/north-before-rim-hills.json');
  const { blocked } = JSON.parse(readFileSync(file, 'utf8')) as { blocked: string };
  const bits = inflateSync(Buffer.from(blocked, 'base64'));
  return Uint8Array.from(
    { length: COLS * ROWS },
    (_, k) => ((bits[k >> 3] as number) >> (k & 7)) & 1,
  );
}

/** Runs `fn` for every cell of the old land that lies in `CHANGED_LAND`. */
export function forChangedCells(fn: (index: number) => void): void {
  for (let index = 0; index < COLS * ROWS; index++) {
    if (inChangedLand(((index % COLS) + 0.5) / 2, (Math.floor(index / COLS) + 0.5) / 2)) fn(index);
  }
}
