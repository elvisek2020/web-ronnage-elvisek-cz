/**
 * The totems of the hall of fame (ADR 0065, docs/modules/client-fame.md): one carved post in every settlement,
 * beside the way over its square. The very last step of the generator: both halves are finished, so nothing
 * else moves, and only the cells under a post close (one square metre each, ./south-solid `SOLID_RADII`).
 */
import type { Canvas } from './canvas';
import type { Point } from './layout';
import type { PropSpec } from './prop-spec';
import { facingDeg } from './south-canvas';
import { solidCells } from './south-solid';
import { floodFrom } from './world';

/** `area` = id of the settlement in the zone content, `toward` = where its front looks (who comes from there reads it). */
export const FAME_TOTEMS: readonly { area: string; at: Point; toward: Point }[] = [
  // Beside the way from the square to the gate, 14 m from the spawn.
  { area: 'town', at: { x: 74, z: 143 }, toward: { x: 65, z: 137 } },
  { area: 'rakosna', at: { x: 397, z: 401 }, toward: { x: 388, z: 402 } },
  { area: 'sedlo', at: { x: 798, z: 418 }, toward: { x: 789, z: 419 } },
  { area: 'hlaska_camp', at: { x: 833, z: 745 }, toward: { x: 825, z: 748 } },
  { area: 'smolna_hut', at: { x: 474, z: 122 }, toward: { x: 470, z: 134 } },
  { area: 'rakosna_south', at: { x: 474, z: 594 }, toward: { x: 466, z: 597 } },
  { area: 'alder_camp', at: { x: 73, z: 807 }, toward: { x: 75, z: 817 } },
  // The main square, between the waystone and the northern stalls.
  { area: 'kotvin', at: { x: 513, z: 1296 }, toward: { x: 519, z: 1303 } },
  { area: 'solnicky', at: { x: 173, z: 1239 }, toward: { x: 175, z: 1248 } },
  { area: 'podmajaci', at: { x: 790, z: 1364 }, toward: { x: 787, z: 1356 } },
  // P1, last on purpose: its prop comes after those of the shoals.
  { area: 'brodec', at: { x: 457, z: 1665 }, toward: { x: 449, z: 1661 } },
];

/** Open ground all around a post (m): nobody gets stuck behind it. */
const ROOM_M = 1.8;

/**
 * Closes the cells of the posts in every canvas that holds them (the old land has two, ./south) and returns their
 * props. Throws where the ground is not open and reachable all around.
 */
export function placeTotems(canvases: readonly Canvas[], spawn: Point): PropSpec[] {
  const [whole] = canvases;
  if (!whole) return [];
  const reached = floodFrom(whole, whole.indexAt(spawn.x, spawn.z));
  return FAME_TOTEMS.map(({ area, at, toward }) => {
    const prop: PropSpec = {
      model: 'fame_totem',
      ...at,
      rotationDeg: facingDeg(toward.x - at.x, toward.z - at.z),
    };
    whole.forCircle(at.x, at.z, ROOM_M, (index, x, z) => {
      if (!reached[index])
        throw new Error(`map-gen: no room for the totem of ${area} at (${x}, ${z})`);
    });
    for (const index of solidCells({ canvas: whole }, prop)) {
      for (const canvas of canvases) if (index < canvas.blocked.length) canvas.blocked[index] = 1;
    }
    return prop;
  });
}
