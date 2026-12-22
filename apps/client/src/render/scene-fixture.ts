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
import { bytesToBase64 } from './scene-codec';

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

/**
 * A small town for the M4.3.1 prop tests (96 x 64 m, 8 m ground cells, flat grass with a cobble
 * square): two collinear walls and a turned one, the gate in line with them, two houses, the well,
 * two stalls and trees in three 32 m chunks (tree LOD).
 */
export function townScene(): ZoneScene {
  const cols = 12;
  const rows = 8;
  const palette = [...GROUND_TYPES];
  const cells = Array.from({ length: cols * rows }, (_, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    return palette.indexOf(col >= 3 && col <= 6 && row >= 2 && row <= 4 ? 'cobble' : 'grass');
  });
  const props: MapProp[] = [
    { model: 'wall', x: 20, z: 4, rot: 0, scale: 1, width: 12, depth: 1, height: 3.5 },
    { model: 'wall', x: 32, z: 4, rot: 0, scale: 1, width: 12, depth: 1, height: 3.5 },
    {
      model: 'wall',
      x: 14.5,
      z: 10,
      rot: -Math.PI / 2,
      scale: 1,
      width: 11,
      depth: 1,
      height: 3.5,
    },
    { model: 'gate', x: 42, z: 4, rot: 0, scale: 1, width: 8, depth: 1.2, height: 5 },
    { model: 'house', x: 30, z: 20, rot: 0, scale: 1, width: 10, depth: 8, height: 5 },
    { model: 'house', x: 52, z: 22, rot: Math.PI / 2, scale: 1, width: 8, depth: 6, height: 5 },
    { model: 'well', x: 40, z: 30, rot: 0, scale: 1, width: 2.5, depth: 2.5, height: 2.4 },
    { model: 'stall', x: 34, z: 32, rot: 0, scale: 1, width: 3, depth: 2, height: 2.5 },
    { model: 'stall', x: 46, z: 33, rot: 0, scale: 1, width: 3, depth: 2, height: 2.5 },
    { model: 'tree_oak', x: 10, z: 50, rot: 0, scale: 1 },
    { model: 'tree_oak', x: 12, z: 56, rot: 0, scale: 1 },
    { model: 'tree_pine', x: 80, z: 50, rot: 0, scale: 1 },
    { model: 'tree_oak', x: 70, z: 10, rot: 0, scale: 1 },
  ];
  return {
    id: 'map.town',
    source: 'town.tmj',
    width_m: 96,
    depth_m: 64,
    ground: { cell_size_m: 8, cols, rows, palette, runs: encodeGroundRuns(cells) },
    spawns: [{ kind: 'player_spawn', name: 'start', x: 40, z: 26 }],
    areas: [],
    props,
  };
}

// --- M6.2 synthetic world (docs/milestones/M6.2.md §16: W3 develops against it until the 1024 m
// map lands) -----------------------------------------------------------------------------------

/** base64 height field of `cols * rows` samples every `spacing` m (`HeightField` encoding). */
export function encodeHeightField(
  cols: number,
  rows: number,
  spacing: number,
  heightAt: (x: number, z: number) => number,
): NonNullable<ZoneScene['height']> {
  const bytes = new Uint8Array(cols * rows * 2);
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const raw = Math.min(
        Math.max(Math.round((heightAt(i * spacing, j * spacing) + 100) * 100), 0),
        65_535,
      );
      const k = (j * cols + i) * 2;
      bytes[k] = raw & 0xff;
      bytes[k + 1] = raw >> 8;
    }
  }
  return { spacing_m: spacing, cols, rows, offset_m: 100, scale: 100, data: bytesToBase64(bytes) };
}

/**
 * Relief of `hillsScene`: flat west half (the "valley"), a hill rising to 24 m in the east and a
 * lake basin carved 2.5 m deep into the slope in the south-east.
 */
export function hillsHeight(x: number, z: number): number {
  if (x < 64) return 0;
  if (x > 82 && x < 118 && z > 112 && z < 122) return -2.5;
  const d = Math.hypot(x - 104, z - 64);
  return Math.max(0, 24 - d * 0.6) + (x - 64) * 0.05;
}

/**
 * 128 x 128 m world for the M6.2 tests: 1 m ground cells, a 4 m height field (33 x 33 samples) and
 * an 8 m biome grid (west half `valley`, east half `dusk_forest`, a `lake` strip in the south).
 * Ground: grass; a north-south stream (water x 30–33) with a ford (z 40–43); a dirt road along
 * z 70–72; forest in the north-east; rock on the hill top (x 100–108, z 60–68); a lake pool in the
 * south-east (water x 80–120, z 110–124) with a sand rim; snow and ember patches; a waystone and a
 * waterfall prop.
 */
export function hillsScene(): ZoneScene {
  const size = 128;
  const palette = [...GROUND_TYPES];
  const index = (type: GroundType) => palette.indexOf(type);
  const cells = new Array<number>(size * size);
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      let type: GroundType = 'grass';
      if (col >= 30 && col < 33) type = row >= 40 && row < 43 ? 'ford' : 'water';
      else if (row >= 70 && row < 72) type = 'dirt';
      else if (col >= 80 && col < 120 && row >= 110 && row < 124) type = 'water';
      else if (col >= 78 && col < 122 && row >= 108 && row < 126) type = 'sand';
      else if (col >= 100 && col < 108 && row >= 60 && row < 68) type = 'rock';
      else if (col >= 120 && row < 8) type = 'snow';
      else if (col >= 120 && row >= 40 && row < 44) type = 'ember';
      else if (col >= 70 && row < 30) type = 'forest';
      cells[row * size + col] = index(type);
    }
  }
  const biomeCols = size / 8;
  const biomes = Array.from({ length: biomeCols * biomeCols }, (_, i) => {
    const col = i % biomeCols;
    const row = Math.floor(i / biomeCols);
    if (col < 8) return 0;
    return row >= 13 ? 2 : 1;
  });
  return {
    id: 'map.hills',
    source: 'hills.tmj',
    width_m: size,
    depth_m: size,
    ground: { cell_size_m: 1, cols: size, rows: size, palette, runs: encodeGroundRuns(cells) },
    spawns: [{ kind: 'player_spawn', name: 'start', x: 20, z: 60 }],
    areas: [],
    props: [
      { model: 'waystone', x: 48, z: 71, rot: 0, scale: 1 },
      { model: 'tree_pine', x: 10, z: 10, rot: 0, scale: 1 },
      { model: 'waterfall', x: 31.5, z: -4, rot: 0, scale: 1, width: 6, height: 20 },
    ],
    height: encodeHeightField(33, 33, 4, hillsHeight),
    biome: {
      cell_size_m: 8,
      cols: biomeCols,
      rows: biomeCols,
      palette: ['valley', 'dusk_forest', 'lake'],
      runs: encodeGroundRuns(biomes),
    },
  };
}
