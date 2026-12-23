/**
 * What is too steep to walk, cell by cell (M6.3 §17.3 for the coast, the whole zone since M4.17, ADR 0060):
 * open land climbs up to `WALK_SLOPE`; what is steeper closes AND turns to rock, so a wall is always seen.
 */
import { fbm, valueNoise } from './random';

/** Open land closes, as rock, where the ground is steeper than this (rise per metre, plus noise). */
export const WALK_SLOPE = 0.4;
/** Mountains show rock from this slope on, and rock flatter than this is open. */
export const ROCK_SLOPE = 0.3;

interface Field {
  at(x: number, z: number): number;
}

/** Slope of the drawn ground at a point (bilinear field, central differences over 2 m). */
export function slopeAt(field: Field, x: number, z: number): number {
  const gx = (field.at(x + 1, z) - field.at(x - 1, z)) / 2;
  const gz = (field.at(x, z + 1) - field.at(x, z - 1)) / 2;
  return Math.hypot(gx, gz);
}

/** Domain-warped noise that frays the edge of the rock; `seeds` = four noise seeds. */
export function rockFray(
  seeds: readonly [number, number, number, number],
  x: number,
  z: number,
  amplitude: number,
): number {
  const wx = x + 6 * (fbm(seeds[0], x, z, 24) - 0.5);
  const wz = z + 6 * (fbm(seeds[1], x, z, 24) - 0.5);
  return (
    amplitude * (valueNoise(seeds[2], wx, wz, 7) - 0.5) +
    0.05 * (valueNoise(seeds[3], wx, wz, 2.5) - 0.5)
  );
}
