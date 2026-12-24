/** Shapes shared by the layouts and painters of the coast. No data and no imports of layouts, so nothing runs in a circle (M6.4). */
import type { PropStyle } from '@ronnage/content-schema';
import type { Point, Rect } from './layout';

export interface SouthRoad {
  id: string;
  points: readonly Point[];
}

export interface SouthSpawnCircle {
  mob: string;
  at: Point;
  radius: number;
}

/** The side of a building that faces the street. */
export type Front = 'n' | 's' | 'e' | 'w';

export interface TownBuilding {
  id: string;
  model: 'town_house' | 'town_hall' | 'temple' | 'inn' | 'smithy' | 'warehouse' | 'shed';
  area: Rect;
  front: Front;
  height: number;
  /** `town_house` only. */
  style?: PropStyle;
  storeys?: 1 | 2 | 3;
}

/** Height samples of the whole zone (row-major, `cols` × `rows`, every 4 m). */
export interface HeightSamples {
  readonly cols: number;
  readonly rows: number;
  /** Quantised samples (the PNG contents). */
  readonly samples: Uint16Array;
  /** Height (m) of sample (i, j), read back from the quantised value. */
  get(i: number, j: number): number;
  /** Bilinear height at (x, z), clamped to the field. */
  at(x: number, z: number): number;
}
