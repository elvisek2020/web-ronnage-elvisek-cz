/** Shapes of ./scatter and of the lists of the regions (./scatter-west, ./scatter-east; split out in M6.4). */
import type { PropModel } from '@ronnage/content-schema';

/** Prop models the scatter produces (a subset of `PROP_MODELS`). */
export type ScatterKind = Extract<
  PropModel,
  | 'tree_pine'
  | 'tree_oak'
  | 'tree_birch'
  | 'tree_dead'
  | 'tree_twisted'
  | 'bush'
  | 'rock_small'
  | 'rock_large'
  | 'reeds'
>;

export interface ScatterKindRule {
  kind: ScatterKind;
  /** Relative weight among the preset's kinds. */
  weight: number;
  /** Uniform scale range. */
  scale: readonly [number, number];
  /**
   * Collision of the kind in the nav grid (map-gen): `trunk` = 2 x 2 cells (1 x 1 m) around the
   * position (like M4 trees), `round` = cells within `radiusM * scale`, `none` = visual only.
   */
  blocks: 'trunk' | 'round' | 'none';
  radiusM?: number;
}

export interface ScatterPreset {
  /** Probability that a jitter slot holds a candidate (0–1). */
  fill: number;
  /** Slot fill of a grove core (default `GROVE_FILL`). */
  grove?: number;
  kinds: readonly ScatterKindRule[];
}

/** An axis-aligned rectangle in metres (x0 ≤ x < x1, z0 ≤ z < z1). */
export interface ScatterClearing {
  readonly x0: number;
  readonly z0: number;
  readonly x1: number;
  readonly z1: number;
}
