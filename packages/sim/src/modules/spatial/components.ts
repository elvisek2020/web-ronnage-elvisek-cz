import { defineComponent } from '../../core';

/**
 * Position on the zone's ground plane in metres plus facing. Owned by `spatial`; other modules
 * (presence now, movement in M2, mobs in M3) read and write it through this module's index.ts.
 */
export interface Position {
  x: number;
  z: number;
  /** Radians around +Y, three.js convention: 0 faces +Z, PI/2 faces +X. */
  heading: number;
}

export const Position = defineComponent<Position>('spatial.position');

/**
 * The zone an entity lives in (M2). Set together with Position (presence.spawn; mobs in M3), so
 * movement can find the zone's navigation grid. One sim simulates one zone today, but the sim
 * itself does not assume it.
 */
export interface InZone {
  /** Content zone id, e.g. `zone.greenhollow`. */
  zoneId: string;
}

export const InZone = defineComponent<InZone>('spatial.in_zone');
