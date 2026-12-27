/**
 * P1 (docs/milestones/T1.md): where Odlivové mělčiny are. `shoal-creatures.test.ts` asks how much company there is on them.
 */
import { decodeGroundRuns, type ZoneMap } from '@ronnage/content-schema';

/** Is a point on Odlivové mělčiny (biome `tide_flats`, up to the beach of Slaniska)? */
export function shoalsOf({ biome }: Pick<ZoneMap, 'biome'>): (x: number, z: number) => boolean {
  if (!biome) return () => false;
  const { cell_size_m: cell, cols, palette, rows, runs } = biome;
  const cells = decodeGroundRuns(runs, cols * rows);
  const shoals = palette.indexOf('tide_flats');
  return (x, z) => cells[Math.floor(z / cell) * cols + Math.floor(x / cell)] === shoals;
}
