/**
 * Tiny hand-written zone scene for unit tests (4 x 3 m, 1 m ground cells). Not used by the app.
 *
 * Ground (row 0 = north):   grass  grass  water  dirt
 *                           rock   grass  water  bridge
 *                           forest cobble water  dirt
 */
import {
  GROUND_TYPES,
  encodeGroundRuns,
  type GroundType,
  type MapProp,
  type ZoneScene,
} from '@ronnage/content-schema';

const LAYOUT: GroundType[][] = [
  ['grass', 'grass', 'water', 'dirt'],
  ['rock', 'grass', 'water', 'bridge'],
  ['forest', 'cobble', 'water', 'dirt'],
];

const PROPS: MapProp[] = [
  { model: 'tree_pine', x: 0.5, z: 0.5, rot: 0, scale: 1 },
  { model: 'house', x: 1, z: 1, rot: Math.PI / 2, scale: 1, width: 2, depth: 3, height: 2.5 },
  { model: 'tree_pine', x: 1.5, z: 0.5, rot: 0, scale: 1.2 },
  { model: 'rock_large', x: 0.5, z: 1.5, rot: 0, scale: 1, width: 1.4 },
  { model: 'tree_oak', x: 0.5, z: 2.5, rot: 0, scale: 1 },
  { model: 'bush', x: 1.5, z: 2.5, rot: 0, scale: 1 },
  { model: 'rock_small', x: 3.5, z: 0.5, rot: 0, scale: 1 },
  { model: 'bridge', x: 2.5, z: 1.5, rot: 0, scale: 1, width: 3, depth: 1 },
  { model: 'wall', x: 3.5, z: 2.5, rot: Math.PI / 2, scale: 1, width: 1, depth: 0.5 },
  { model: 'well', x: 1.5, z: 1.5, rot: 0, scale: 1 },
  { model: 'stall', x: 3.5, z: 1.5, rot: 0, scale: 1 },
  { model: 'fence', x: 0.5, z: 0.2, rot: 0, scale: 1, width: 1 },
  { model: 'gate', x: 3.8, z: 1.5, rot: Math.PI / 2, scale: 1, width: 1 },
];

export function tinyScene(): ZoneScene {
  const palette = [...GROUND_TYPES];
  const cells = LAYOUT.flat().map((type) => palette.indexOf(type));
  return {
    id: 'map.tiny',
    source: 'tiny.tmj',
    width_m: 4,
    depth_m: 3,
    ground: { cell_size_m: 1, cols: 4, rows: 3, palette, runs: encodeGroundRuns(cells) },
    spawns: [{ kind: 'player_spawn', name: 'start', x: 1.5, z: 1.5 }],
    areas: [],
    props: PROPS.map((prop) => ({ ...prop })),
  };
}
