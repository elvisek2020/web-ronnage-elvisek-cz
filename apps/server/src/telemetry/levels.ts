/**
 * P1.2 pure telemetry helpers (docs/milestones/P1.2.md §5.3): level bands, funnel steps of a
 * level-up, heat map cells and hour buckets. No ids anywhere: inputs are levels and positions.
 */
import {
  FUNNEL_LEVEL_STEPS,
  LEVEL_BAND_SIZE,
  type NewcomerFunnelStep,
  TELEMETRY_HEAT_CELL_M,
} from './types';

/** The first level a level-up can reach. */
const FIRST_BAND_START = 2;
/** `telemetry_heat.cell_x/cell_z` are smallint. */
const MAX_HEAT_CELL = 32_767;
const HOUR_MS = 3_600_000;

/** Upper bound used for bands: at least the first band's start, so the label set is never empty. */
function effectiveMax(maxLevel: number): number {
  return Number.isFinite(maxLevel)
    ? Math.max(FIRST_BAND_START, Math.trunc(maxLevel))
    : FIRST_BAND_START;
}

/** Lower bound of the band containing `level` (2, 6, 11, 16, …). */
function bandStartOf(level: number): number {
  if (level <= LEVEL_BAND_SIZE) return FIRST_BAND_START;
  return Math.floor((level - 1) / LEVEL_BAND_SIZE) * LEVEL_BAND_SIZE + 1;
}

/** Upper bound of the band starting at `start` (5, 10, 15, …), clamped to `max`. */
function bandEndOf(start: number, max: number): number {
  const end = start === FIRST_BAND_START ? LEVEL_BAND_SIZE : start + LEVEL_BAND_SIZE - 1;
  return Math.min(end, max);
}

/**
 * Band label of a level reached by a level-up, bands of `LEVEL_BAND_SIZE` starting at 2:
 * 2..5 → `2-5`, 6..10 → `6-10`, 11..15 → `11-15`, 16..20 → `16-20`; the upper bound of the last
 * band is clamped to `maxLevel` (`balance.xp_curve.max_level`), so the label set is bounded by
 * content. Levels below 2 map to `2-5`, above `maxLevel` to the last band.
 */
export function levelBandOf(level: number, maxLevel: number): string {
  const max = effectiveMax(maxLevel);
  const finite = Number.isFinite(level) ? Math.trunc(level) : FIRST_BAND_START;
  const clamped = Math.min(max, Math.max(FIRST_BAND_START, finite));
  const start = bandStartOf(clamped);
  return `${start}-${bandEndOf(start, max)}`;
}

/** Every label `levelBandOf` can return for `maxLevel`, ascending (to pre-create zero series). */
export function levelBands(maxLevel: number): string[] {
  const max = effectiveMax(maxLevel);
  const bands: string[] = [];
  let start = FIRST_BAND_START;
  while (start <= max) {
    const end = bandEndOf(start, max);
    bands.push(`${start}-${end}`);
    start = end + 1;
  }
  return bands;
}

/**
 * Funnel steps crossed by a level-up from `previousLevel` to `level` (`FUNNEL_LEVEL_STEPS` with
 * previousLevel < step.level <= level), in order.
 */
export function funnelStepsOfLevelUp(previousLevel: number, level: number): NewcomerFunnelStep[] {
  return FUNNEL_LEVEL_STEPS.filter((s) => previousLevel < s.level && s.level <= level).map(
    (s) => s.step,
  );
}

/** One coordinate's cell: `floor(v / 8)`, 0 for negative or non-finite values, smallint bound. */
function cellOf(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(MAX_HEAT_CELL, Math.max(0, Math.floor(value / TELEMETRY_HEAT_CELL_M)));
}

/** Heat map cell of a position (`floor(v / TELEMETRY_HEAT_CELL_M)`, never negative). */
export function heatCellOf(x: number, z: number): { cellX: number; cellZ: number } {
  return { cellX: cellOf(x), cellZ: cellOf(z) };
}

/** Start of the UTC hour containing `epochMs`. */
export function hourBucketOf(epochMs: number): Date {
  return new Date(Math.floor(epochMs / HOUR_MS) * HOUR_MS);
}
