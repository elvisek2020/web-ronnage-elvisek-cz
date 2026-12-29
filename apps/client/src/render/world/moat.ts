/**
 * H1: the moat of the castle Strážov (docs/modules/client-castle.md „Příkop“). Its level is written in the plan (`CASTLE.water` of
 * @ronnage/shared): between a cliff and the slope of the ward the rule of rivers and lakes (the lowest bank) finds none, and on steep banks the
 * surface would hang down with them. Pure.
 */
import type { ZoneScene } from '@ronnage/content-schema';
import { CASTLE, CASTLE_BRIDGE, CASTLE_MOAT, inCastleRect } from '@ronnage/shared';
import type { GroundField } from './ground-palette';

/** Level of the moat (m over the sea). */
export const MOAT_LEVEL_M = CASTLE.court + CASTLE.water;
/** The surface runs on so far into its banks (m). */
const RIM_M = 2;

/** Whether the castle stands in a scene. */
export const hasCastle = ({ floors }: Pick<ZoneScene, 'floors'>): boolean =>
  floors?.some(({ x, z }) => x === CASTLE_BRIDGE.x && z === CASTLE_BRIDGE.z) ?? false;

/** The level where a point lies in the moat or on its rim, null elsewhere. */
export const moatLevelAt = (x: number, z: number): number | null =>
  CASTLE_MOAT.some(({ x0, z0, x1, z1 }) =>
    inCastleRect({ x0: x0 - RIM_M, z0: z0 - RIM_M, x1: x1 + RIM_M, z1: z1 + RIM_M }, x, z),
  )
    ? MOAT_LEVEL_M
    : null;

/** Writes the level into every wet cell of the moat, those under the bridge included. In place. */
export function levelMoat(water: Float32Array, { cols, rows, cellSize }: GroundField): void {
  for (const { x0, z0, x1, z1 } of CASTLE_MOAT) {
    const from = (at: number) => Math.max(0, Math.floor(at / cellSize));
    for (let row = from(z0); row < Math.min(rows, z1 / cellSize); row++)
      for (let col = from(x0); col < Math.min(cols, x1 / cellSize); col++) {
        const i = row * cols + col;
        if (!Number.isNaN(water[i])) water[i] = MOAT_LEVEL_M;
      }
  }
}
