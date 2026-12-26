/** Shared by the walkability audits (./south-solid.test.ts, ./north-solid.test.ts): what stands on the land. */
import type { ScatterInstance } from '@ronnage/shared';
import type { Canvas } from './canvas';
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
