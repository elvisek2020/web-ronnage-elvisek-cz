/**
 * M6.3 strip layout of the `field` ground (docs/milestones/M6.3.md §4.3): long strips along the fields
 * of Kotvín, cut into furlongs, each with one crop. Shared so the generator puts the hay stacks on the
 * stubble the client draws there. Pure arithmetic, nothing here shapes collision.
 */

/** Unit vector across the strips (world x, z): the rows run almost west–east, 9° off the grid. */
export const CROP_ACROSS: readonly [number, number] = [0.156, 0.988];
/** Width of one strip and length of one furlong (m); every strip shifts its furlongs. */
export const CROP_STRIP_M = 11;
export const CROP_FURLONG_M = 47;
export const CROP_SHIFT_M = 17;
/** Bare balk at every border between two crops (m, on each side). */
export const CROP_BALK_M = 0.45;

export const CROP_KINDS = ['wheat', 'cabbage', 'plough', 'stubble'] as const;
export type CropKind = (typeof CROP_KINDS)[number];
/** Crop by (2 · strip + 3 · furlong) mod 5: neighbours always differ, except two wheat furlongs in a row. */
export const CROP_CYCLE: readonly CropKind[] = ['wheat', 'cabbage', 'plough', 'wheat', 'stubble'];

const mod = (value: number, n: number) => ((value % n) + n) % n;

export interface CropCell {
  readonly kind: CropKind;
  /** Distance (m) to the nearest border of the strip or furlong. */
  readonly inset: number;
}

/** The crop at a world point (as if the whole world were a field). */
export function cropAt(x: number, z: number): CropCell {
  const across = x * CROP_ACROSS[0] + z * CROP_ACROSS[1];
  const strip = Math.floor(across / CROP_STRIP_M);
  const along = x * CROP_ACROSS[1] - z * CROP_ACROSS[0] + strip * CROP_SHIFT_M;
  const furlong = Math.floor(along / CROP_FURLONG_M);
  const inStrip = across - strip * CROP_STRIP_M;
  const inFurlong = along - furlong * CROP_FURLONG_M;
  return {
    kind: CROP_CYCLE[mod(2 * strip + 3 * furlong, CROP_CYCLE.length)] as CropKind,
    inset: Math.min(inStrip, CROP_STRIP_M - inStrip, inFurlong, CROP_FURLONG_M - inFurlong),
  };
}
