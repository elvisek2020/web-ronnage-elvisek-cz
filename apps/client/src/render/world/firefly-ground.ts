/**
 * M6.3 (docs/modules/client-atmosphere.md): where fireflies may glow on the coast. One texel per 4 m,
 * open where all the ground around it is green; the sea, the beach, streets and the quay are closed. The
 * old zone north of the coast stays open everywhere (its nights keep their look). Pure (tested).
 */
import type { GroundType, ZoneScene } from '@ronnage/content-schema';
import type { ParticleMask } from '../atmosphere/particles';
import { decodeGround, groundTypeAt } from './ground-palette';

/** Edge of one texel (m). */
export const FIREFLY_CELL_M = 4;
/** The coast begins here (z, m). */
const COAST_FROM_Z = 1024;
const GREEN: ReadonlySet<GroundType | null> = new Set<GroundType>([
  'grass',
  'forest',
  'heath',
  'field',
]);

/** The mask of a scene; null when no coast belongs to it. */
export function fireflyGround(scene: ZoneScene): ParticleMask | null {
  const ground = decodeGround(scene);
  const width = ground.cols * ground.cellSize;
  const depth = ground.rows * ground.cellSize;
  if (depth <= COAST_FROM_Z) return null;
  const cols = Math.ceil(width / FIREFLY_CELL_M);
  const rows = Math.ceil(depth / FIREFLY_CELL_M);
  const data = new Uint8Array(cols * rows).fill(255);
  const green = (x: number, z: number) =>
    GREEN.has(
      groundTypeAt(ground, Math.floor(x / ground.cellSize), Math.floor(z / ground.cellSize)),
    );
  for (let row = Math.floor(COAST_FROM_Z / FIREFLY_CELL_M); row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const x = (col + 0.5) * FIREFLY_CELL_M;
      const z = (row + 0.5) * FIREFLY_CELL_M;
      const r = FIREFLY_CELL_M * 0.6;
      const open =
        green(x, z) && green(x - r, z) && green(x + r, z) && green(x, z - r) && green(x, z + r);
      if (!open) data[row * cols + col] = 0;
    }
  }
  return { cols, rows, width: cols * FIREFLY_CELL_M, depth: rows * FIREFLY_CELL_M, data };
}
