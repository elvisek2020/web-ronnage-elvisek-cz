/**
 * R2.3 (docs/milestones/R2.md §20.2): the store of the camp U Hlásky, what the Popeláři want to burn in the step `store` of
 * `event.foreign_fire`: the wagons of Oldřich just inside the west gate, north of the way through it. They always stand there.
 *
 * Placed after the totems, as the very last things of the map: only the cells under them close, nothing else moves.
 */
import type { Canvas } from './canvas';
import type { Point } from './layout';
import type { PropSpec } from './prop-spec';
import { solidCells } from './south-solid';
import { floodFrom } from './world';

export const CAMP_STORE: readonly PropSpec[] = [
  { model: 'wagon', x: 817.8, z: 734.6, rotationDeg: 0 },
  { model: 'wagon', style: 'handcart', x: 821.8, z: 734.8, rotationDeg: 25 },
  { model: 'clutter', style: 'crates', x: 824.6, z: 733.6, rotationDeg: 10 },
  { model: 'clutter', style: 'sacks', x: 824.8, z: 731, rotationDeg: 350 },
];

/** Closes the cells under the store in every canvas that holds them. Throws where something stands there already. */
export function placeCampStore(canvases: readonly Canvas[], spawn: Point): PropSpec[] {
  const [whole] = canvases;
  if (!whole) return [];
  const reached = floodFrom(whole, whole.indexAt(spawn.x, spawn.z));
  for (const prop of CAMP_STORE) {
    for (const index of solidCells({ canvas: whole }, prop)) {
      if (!reached[index])
        throw new Error(`map-gen: no room for the store at (${prop.x}, ${prop.z})`);
      for (const canvas of canvases) if (index < canvas.blocked.length) canvas.blocked[index] = 1;
    }
  }
  return CAMP_STORE.map((prop) => ({ ...prop }));
}
