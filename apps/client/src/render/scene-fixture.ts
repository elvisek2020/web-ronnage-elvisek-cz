/**
 * Tiny hand-written zone scenes for unit tests (1 m ground cells). Not used by the app.
 *
 * `tinyScene` (4 x 3 m):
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
  // M4.3: a small ruined tower and a second bush (density thinning, variants).
  { model: 'ruin_tower', x: 2, z: 2, rot: 0, scale: 0.5 },
  { model: 'bush', x: 2.5, z: 2.5, rot: 0, scale: 0.8 },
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

/**
 * Stream crossing for M4.2 tests (5 x 4 m): a ford across the water and two signposts, one with
 * three boards (same x/z, stacked top-down) and one with a single board.
 *
 * Ground (row 0 = north):   grass  water  water  water  grass
 *                           dirt   ford   ford   ford   dirt
 *                           grass  ford   ford   ford   grass
 *                           grass  water  water  water  grass
 */
const CROSSING: GroundType[][] = [
  ['grass', 'water', 'water', 'water', 'grass'],
  ['dirt', 'ford', 'ford', 'ford', 'dirt'],
  ['grass', 'ford', 'ford', 'ford', 'grass'],
  ['grass', 'water', 'water', 'water', 'grass'],
];

const CROSSING_PROPS: MapProp[] = [
  // West pole: towards the east bank (+x), back north (-z), south (+z).
  { model: 'signpost', x: 0.5, z: 2.5, rot: Math.PI / 2, scale: 1, label_key: 'sign.to_hollow' },
  { model: 'tree_pine', x: 0.5, z: 0.5, rot: 0, scale: 1 },
  { model: 'signpost', x: 0.5, z: 2.5, rot: Math.PI, scale: 1, label_key: 'sign.to_town' },
  {
    model: 'signpost',
    x: 0.505,
    z: 2.495,
    rot: 0,
    scale: 1,
    label_key: 'sign.to_honey_meadow',
  },
  // East pole: one board pointing west (-x).
  { model: 'signpost', x: 4.5, z: 2.5, rot: -Math.PI / 2, scale: 1, label_key: 'sign.to_town' },
];

export function crossingScene(): ZoneScene {
  const palette = [...GROUND_TYPES];
  const cells = CROSSING.flat().map((type) => palette.indexOf(type));
  return {
    id: 'map.crossing',
    source: 'crossing.tmj',
    width_m: 5,
    depth_m: 4,
    ground: { cell_size_m: 1, cols: 5, rows: 4, palette, runs: encodeGroundRuns(cells) },
    spawns: [{ kind: 'player_spawn', name: 'start', x: 0.5, z: 1.5 }],
    areas: [],
    props: CROSSING_PROPS.map((prop) => ({ ...prop })),
  };
}
