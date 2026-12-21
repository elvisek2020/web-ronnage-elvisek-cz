/**
 * Deterministic generator of the zone map `zone.greenhollow` ("Zelená úžlabina"): a Tiled map
 * (content/maps/greenhollow.tmj) plus its tileset images. Layout and fixed coordinates:
 * docs/milestones/M2.md §4.4 (constants in ./layout); file format: §4.2 (`TiledMapSchema` in
 * @ronnage/content-build). Editing conventions: docs/maps.md.
 *
 * Pure: the same seed gives byte-identical files (own seeded PRNG, own deflate encoder, no Date /
 * Math.random, no I/O; src/cli.ts writes the files).
 */
import {
  TILED_CELL_SIZE_PROPERTY,
  TILED_GROUND_PROPERTY,
  TILED_LAYERS,
  TILED_PROP_PROPERTIES,
  type TiledMap,
  type TiledObject,
  type TiledProperty,
} from '@ronnage/content-build';
import {
  GROUND_TYPES,
  MAP_CELL_SIZE_M,
  type GroundType,
  type PropModel,
} from '@ronnage/content-schema';
import { zlibDeflate } from './deflate';
import {
  BEGINNER_AREA_NAME,
  BORDER_M,
  BRIDGE,
  CLEARING,
  EAST_FIELDS,
  FORD,
  FOREST,
  GATE_PROP,
  GATE_Z0,
  GATE_Z1,
  HONEY_MEADOW_BUSHES,
  HOUSES,
  KEEP_FREE_POINTS,
  KEEP_FREE_SEGMENTS,
  MARKET_SQUARE,
  MOB_AREAS,
  PASTURE,
  PASTURE_OPENING_Z0,
  PASTURE_OPENING_Z1,
  PATH_CLEARANCE_M,
  PATH_HALF_WIDTH_M,
  PATHS,
  PLAYER_SPAWN,
  rect,
  ROCKY_SLOPE,
  RUIN_TOWER,
  RUIN_TOWER_BLOCK_RADIUS_M,
  SIGNPOST_RESERVE_M,
  SIGNPOSTS,
  signRotationDeg,
  STALLS,
  STREAM_HALF_WIDTH_M,
  streamCentreX,
  TOWN,
  TOWN_ROAD,
  WALL_THICKNESS_M,
  WELL,
  WEST_MEADOW,
  ZONE_SIZE_M,
  type Point,
  type Rect,
} from './layout';
import { createImage, encodePng, setPixel, type Rgba } from './png';
import { fbm, hashInts, stream, valueNoise, type Rand } from './random';

export * from './layout';

export interface GeneratedFile {
  /** Path relative to content/maps, e.g. `greenhollow.tmj` or `terrain.png`. */
  path: string;
  contents: Uint8Array;
}

export interface GeneratedMap {
  /** The Tiled document (written as JSON to `greenhollow.tmj`). */
  map: TiledMap;
  /** Every file to write under content/maps (the .tmj and the tileset PNGs). */
  files: GeneratedFile[];
}

export const DEFAULT_SEED = 20261221;
export const MAP_FILE = 'greenhollow.tmj';
export const TERRAIN_IMAGE = 'terrain.png';
export const COLLISION_IMAGE = 'collision.png';
/** Editor pixels per tile (display only; metres = px / TILE_PX * MAP_CELL_SIZE_M). */
export const TILE_PX = 16;
const PX_PER_M = TILE_PX / MAP_CELL_SIZE_M;

/** First gid of the terrain tileset (tile id i = GROUND_TYPES[i]) and of the collision tile. */
export const TERRAIN_FIRST_GID = 1;
export const COLLISION_GID = TERRAIN_FIRST_GID + GROUND_TYPES.length;

/**
 * Collision radii of round props (documented in docs/maps.md; the client sizes its models to
 * match): rock_large 1.5 m x scale, rock_small 0.5 m x scale, well WELL.radius; tree trunks block
 * 2 x 2 cells (1 x 1 m) around the tree position, bushes are visual only.
 */
export const ROCK_LARGE_RADIUS_M = 1.5;
export const ROCK_SMALL_RADIUS_M = 0.5;

/** Editor colours of the terrain tiles (display only; the client has its own palette). */
const TERRAIN_COLORS: Record<GroundType, Rgba> = {
  grass: [104, 160, 76, 255],
  forest: [58, 112, 58, 255],
  dirt: [160, 124, 80, 255],
  cobble: [146, 142, 134, 255],
  water: [64, 124, 190, 255],
  rock: [122, 116, 108, 255],
  bridge: [140, 92, 46, 255],
  ford: [128, 176, 196, 255],
};

const GROUND_INDEX = Object.fromEntries(GROUND_TYPES.map((type, index) => [type, index])) as Record<
  GroundType,
  number
>;

// --- grid canvas ----------------------------------------------------------------------------------

const COLS = ZONE_SIZE_M / MAP_CELL_SIZE_M;
const ROWS = ZONE_SIZE_M / MAP_CELL_SIZE_M;
const centre = (index: number) => (index + 0.5) * MAP_CELL_SIZE_M;

class Canvas {
  readonly ground = new Uint8Array(COLS * ROWS);
  readonly blocked = new Uint8Array(COLS * ROWS);
  /** Cells where no random obstacle may go (town, paths + clearance, stream banks, ...). */
  readonly reserved = new Uint8Array(COLS * ROWS);
  /** Cells covered by a placed prop (plus margin): natural props never overlap. */
  readonly occupied = new Uint8Array(COLS * ROWS);

  /** Calls fn for every cell whose centre lies in the rect. */
  forRect(area: Rect, fn: (index: number, x: number, z: number) => void): void {
    const c0 = Math.max(0, Math.ceil(area.x0 / MAP_CELL_SIZE_M - 0.5));
    const c1 = Math.min(COLS - 1, Math.ceil(area.x1 / MAP_CELL_SIZE_M - 0.5) - 1);
    const r0 = Math.max(0, Math.ceil(area.z0 / MAP_CELL_SIZE_M - 0.5));
    const r1 = Math.min(ROWS - 1, Math.ceil(area.z1 / MAP_CELL_SIZE_M - 0.5) - 1);
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) fn(r * COLS + c, centre(c), centre(r));
    }
  }

  /** Calls fn for every cell whose centre is within `radius` of (x, z). */
  forCircle(x: number, z: number, radius: number, fn: (index: number) => void): void {
    this.forRect(rect(x - radius, z - radius, x + radius, z + radius), (index, cx, cz) => {
      const dx = cx - x;
      const dz = cz - z;
      if (dx * dx + dz * dz <= radius * radius) fn(index);
    });
  }

  forAll(fn: (index: number, x: number, z: number) => void): void {
    this.forRect(rect(0, 0, ZONE_SIZE_M, ZONE_SIZE_M), fn);
  }

  paint(area: Rect, ground: GroundType | null, blocked: 0 | 1 | null): void {
    this.forRect(area, (index) => {
      if (ground !== null) this.ground[index] = GROUND_INDEX[ground];
      if (blocked !== null) this.blocked[index] = blocked;
    });
  }

  /** True when every cell of the area is walkable, unreserved and unoccupied. */
  isFree(area: Rect): boolean {
    let free = true;
    this.forRect(area, (index) => {
      if (this.blocked[index] || this.reserved[index] || this.occupied[index]) free = false;
    });
    return free;
  }
}

// --- geometry helpers -------------------------------------------------------------------------------

function distanceToSegment(px: number, pz: number, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const lengthSq = dx * dx + dz * dz;
  const t =
    lengthSq === 0 ? 0 : Math.max(0, Math.min(1, ((px - a.x) * dx + (pz - a.z) * dz) / lengthSq));
  const ex = a.x + t * dx - px;
  const ez = a.z + t * dz - pz;
  return Math.sqrt(ex * ex + ez * ez);
}

function distanceToPaths(x: number, z: number): number {
  let best = Infinity;
  for (const path of PATHS) {
    for (let i = 0; i + 1 < path.length; i++) {
      best = Math.min(best, distanceToSegment(x, z, path[i] as Point, path[i + 1] as Point));
    }
  }
  return best;
}

const inRect = (area: Rect, x: number, z: number) =>
  x >= area.x0 && x < area.x1 && z >= area.z0 && z < area.z1;
const expand = (area: Rect, margin: number): Rect =>
  rect(area.x0 - margin, area.z0 - margin, area.x1 + margin, area.z1 + margin);
/** 0 at the rect edge (or outside), 1 at `fade` metres inside. */
function edgeFade(area: Rect, x: number, z: number, fade: number): number {
  const inside = Math.min(x - area.x0, area.x1 - x, z - area.z0, area.z1 - z);
  return Math.max(0, Math.min(1, inside / fade));
}
const isWater = (x: number, z: number) => Math.abs(x - streamCentreX(z)) < STREAM_HALF_WIDTH_M;
const snapHalf = (value: number) => Math.round(value / MAP_CELL_SIZE_M) * MAP_CELL_SIZE_M;
const round2 = (value: number) => Math.round(value * 100) / 100;

// --- props -------------------------------------------------------------------------------------------

interface PropSpec {
  model: PropModel;
  x: number;
  z: number;
  /** Clockwise degrees as seen in Tiled. */
  rotationDeg?: number;
  scale?: number;
  width?: number;
  depth?: number;
  height?: number;
  /** Write as an axis-aligned rectangle (footprint) instead of a point. */
  rect?: boolean;
  /** `signpost` only: i18n key of the board text (string property `label_key`, M4.2). */
  labelKey?: string;
}

function floatProperty(name: string, value: number): TiledProperty {
  return { name, type: 'float', value };
}

// --- generator ------------------------------------------------------------------------------------

/** Same seed => byte-identical files (seeded PRNG, no Date / Math.random). */
export function generateGreenhollow(seed = DEFAULT_SEED): GeneratedMap {
  const canvas = new Canvas();
  const props: PropSpec[] = [];
  const noiseSeed = hashInts(seed, 1);

  paintNaturalGround(canvas, noiseSeed);
  paintPaths(canvas);
  paintTown(canvas, props);
  paintStreamAndBridge(canvas, props);
  paintPasture(canvas, props);
  placeBeginnerMeadow(props);
  placeSignposts(props);
  paintBorder(canvas);
  reserveFreeSpace(canvas);
  placeRuinTower(canvas, props);
  scatterNature(canvas, props, seed, noiseSeed);

  const map = buildTiledMap(canvas, props, seed);
  const json = `${JSON.stringify(sortKeys(map), null, 2)}\n`;
  return {
    map,
    files: [
      { path: MAP_FILE, contents: new TextEncoder().encode(json) },
      { path: TERRAIN_IMAGE, contents: terrainTilesetImage() },
      { path: COLLISION_IMAGE, contents: collisionTileImage() },
    ],
  };
}

function paintNaturalGround(canvas: Canvas, noiseSeed: number): void {
  const forestSeed = hashInts(noiseSeed, 11);
  const rockSeed = hashInts(noiseSeed, 12);
  const meadowSeed = hashInts(noiseSeed, 13);
  canvas.forAll((index, x, z) => {
    let ground: GroundType = 'grass';
    const forestness = edgeFade(FOREST, x, z, 10) * (1 - 0.85 * edgeFade(CLEARING, x, z, 6));
    if (forestness > 0 && fbm(forestSeed, x, z, 18) < forestness * 0.72) ground = 'forest';
    const rockiness = edgeFade(ROCKY_SLOPE, x, z, 12);
    if (rockiness > 0 && fbm(rockSeed, x, z, 14) > 1 - rockiness * 0.42) ground = 'rock';
    // A few bare dirt patches in the west meadow.
    if (inRect(WEST_MEADOW, x, z) && fbm(meadowSeed, x, z, 9) > 0.82) ground = 'dirt';
    canvas.ground[index] = GROUND_INDEX[ground];
  });
}

function paintPaths(canvas: Canvas): void {
  canvas.forAll((index, x, z) => {
    if (distanceToPaths(x, z) <= PATH_HALF_WIDTH_M) canvas.ground[index] = GROUND_INDEX.dirt;
  });
}

/** Splits [from, to) into pieces of at most `max` metres (equal lengths). */
function splitSpan(from: number, to: number, max: number): [number, number][] {
  const count = Math.ceil((to - from) / max);
  const step = (to - from) / count;
  return Array.from({ length: count }, (_, i) => [from + i * step, from + (i + 1) * step]);
}

function paintTown(canvas: Canvas, props: PropSpec[]): void {
  const t = WALL_THICKNESS_M;
  // Inner ground: grass with cobble square and road.
  canvas.paint(rect(TOWN.x0 + t, TOWN.z0 + t, TOWN.x1 - t, TOWN.z1 - t), 'grass', 0);
  canvas.paint(MARKET_SQUARE, 'cobble', 0);
  canvas.paint(TOWN_ROAD, 'cobble', 0);

  // Wall ring (blocked) with the east gate opening.
  const north = rect(TOWN.x0, TOWN.z0, TOWN.x1, TOWN.z0 + t);
  const south = rect(TOWN.x0, TOWN.z1 - t, TOWN.x1, TOWN.z1);
  const west = rect(TOWN.x0, TOWN.z0, TOWN.x0 + t, TOWN.z1);
  const east = rect(TOWN.x1 - t, TOWN.z0, TOWN.x1, TOWN.z1);
  for (const wall of [north, south, west, east]) canvas.paint(wall, 'cobble', 1);
  canvas.paint(rect(TOWN.x1 - t, GATE_Z0, TOWN.x1, GATE_Z1), 'cobble', 0);

  const wallHeight = 3.5;
  for (const z of [TOWN.z0 + t / 2, TOWN.z1 - t / 2]) {
    for (const [a, b] of splitSpan(TOWN.x0, TOWN.x1, 12)) {
      props.push({ model: 'wall', x: (a + b) / 2, z, width: b - a, depth: t, height: wallHeight });
    }
  }
  const verticalSpans: [number, number, number][] = [
    ...splitSpan(TOWN.z0 + t, TOWN.z1 - t, 12).map(
      ([a, b]) => [TOWN.x0 + t / 2, a, b] as [number, number, number],
    ),
    ...splitSpan(TOWN.z0 + t, GATE_Z0, 12).map(
      ([a, b]) => [TOWN.x1 - t / 2, a, b] as [number, number, number],
    ),
    ...splitSpan(GATE_Z1, TOWN.z1 - t, 12).map(
      ([a, b]) => [TOWN.x1 - t / 2, a, b] as [number, number, number],
    ),
  ];
  for (const [x, a, b] of verticalSpans) {
    props.push({
      model: 'wall',
      x,
      z: (a + b) / 2,
      rotationDeg: 90,
      width: b - a,
      depth: t,
      height: wallHeight,
    });
  }
  props.push({
    model: 'gate',
    x: GATE_PROP.x,
    z: GATE_PROP.z,
    rotationDeg: 90,
    width: GATE_PROP.width,
    depth: 1.2,
    height: 5,
  });

  // Houses: blocked footprints, `house` props with the footprint size.
  HOUSES.forEach((house, i) => {
    canvas.paint(house, 'dirt', 1);
    props.push({
      model: 'house',
      x: (house.x0 + house.x1) / 2,
      z: (house.z0 + house.z1) / 2,
      width: house.x1 - house.x0,
      depth: house.z1 - house.z0,
      height: [5.5, 5, 5, 6, 5.5, 6][i] ?? 5,
      rect: true,
    });
  });

  // Market stalls.
  for (const stall of STALLS) {
    canvas.paint(stall, null, 1);
    props.push({
      model: 'stall',
      x: (stall.x0 + stall.x1) / 2,
      z: (stall.z0 + stall.z1) / 2,
      width: stall.x1 - stall.x0,
      depth: stall.z1 - stall.z0,
      height: 2.5,
      rect: true,
    });
  }

  // Well: cells within its radius blocked.
  canvas.forCircle(WELL.x, WELL.z, WELL.radius, (index) => {
    canvas.blocked[index] = 1;
  });
  props.push({
    model: 'well',
    x: WELL.x,
    z: WELL.z,
    width: WELL.radius * 2,
    depth: WELL.radius * 2,
    height: 2.4,
  });

  // A few bushes by the houses (visual only, never on a walking line).
  const bushes: Point[] = [
    { x: 43.5, z: 108 },
    { x: 62, z: 108 },
    { x: 77.5, z: 110 },
    { x: 42, z: 156 },
    { x: 76, z: 160 },
    { x: 27, z: 128 },
    { x: 27, z: 145 },
  ];
  bushes.forEach((bush, i) =>
    props.push({ model: 'bush', x: bush.x, z: bush.z, rotationDeg: (i * 47) % 360, scale: 0.9 }),
  );
  // Oaks in the town corners.
  const oaks: Point[] = [
    { x: 28, z: 104 },
    { x: 92, z: 168 },
    { x: 28, z: 168 },
  ];
  oaks.forEach((oak, i) => {
    blockTrunk(canvas, oak.x, oak.z);
    props.push({ model: 'tree_oak', x: oak.x, z: oak.z, rotationDeg: (i * 113) % 360, scale: 1.1 });
  });
}

function paintStreamAndBridge(canvas: Canvas, props: PropSpec[]): void {
  canvas.forAll((index, x, z) => {
    if (isWater(x, z)) {
      canvas.ground[index] = GROUND_INDEX.water;
      canvas.blocked[index] = 1;
    }
  });
  canvas.paint(BRIDGE, 'bridge', 0);
  // M4.2: shallow ford north of the bridge (walkable, drawn differently from deep water).
  canvas.paint(FORD, 'ford', 0);
  props.push({
    model: 'bridge',
    x: (BRIDGE.x0 + BRIDGE.x1) / 2,
    z: (BRIDGE.z0 + BRIDGE.z1) / 2,
    width: BRIDGE.x1 - BRIDGE.x0,
    depth: BRIDGE.z1 - BRIDGE.z0,
    height: 1.2,
    rect: true,
  });
}

function paintPasture(canvas: Canvas, props: PropSpec[]): void {
  const thick = MAP_CELL_SIZE_M;
  const { x0, z0, x1, z1 } = PASTURE;
  const lines: { area: Rect; vertical: boolean }[] = [
    { area: rect(x0, z0, x1, z0 + thick), vertical: false },
    { area: rect(x0, z1 - thick, x1, z1), vertical: false },
    { area: rect(x0, z0 + thick, x0 + thick, z1 - thick), vertical: true },
    { area: rect(x1 - thick, z0 + thick, x1, PASTURE_OPENING_Z0), vertical: true },
    { area: rect(x1 - thick, PASTURE_OPENING_Z1, x1, z1 - thick), vertical: true },
  ];
  for (const { area, vertical } of lines) {
    canvas.paint(area, null, 1);
    const length = vertical ? area.z1 - area.z0 : area.x1 - area.x0;
    props.push({
      model: 'fence',
      x: (area.x0 + area.x1) / 2,
      z: (area.z0 + area.z1) / 2,
      ...(vertical ? { rotationDeg: 90 } : {}),
      width: length,
      depth: 0.2,
      height: 1.2,
    });
  }
}

/** M4.2 beginner meadow: clean grass (reserved from scatter) with a few fixed bushes. */
function placeBeginnerMeadow(props: PropSpec[]): void {
  HONEY_MEADOW_BUSHES.forEach((bush, i) =>
    props.push({ model: 'bush', x: bush.x, z: bush.z, rotationDeg: (i * 71) % 360, scale: 0.85 }),
  );
}

/**
 * M4.2 signposts: one `signpost` prop per board at the pole position, boards in the listed order
 * (top-down), each turned towards its target. Visual only: no collision is painted.
 */
function placeSignposts(props: PropSpec[]): void {
  for (const post of SIGNPOSTS) {
    for (const board of post.boards) {
      props.push({
        model: 'signpost',
        x: post.at.x,
        z: post.at.z,
        rotationDeg: round2(signRotationDeg(post.at, board.toward)),
        labelKey: board.labelKey,
      });
    }
  }
}

function paintBorder(canvas: Canvas): void {
  const s = ZONE_SIZE_M;
  const b = BORDER_M;
  for (const strip of [
    rect(0, 0, s, b),
    rect(0, s - b, s, s),
    rect(0, 0, b, s),
    rect(s - b, 0, s, s),
  ]) {
    canvas.paint(strip, 'rock', 1);
  }
}

/** Marks cells where random scatter must not put anything. */
function reserveFreeSpace(canvas: Canvas): void {
  const reserve = (index: number) => {
    canvas.reserved[index] = 1;
  };
  canvas.forRect(expand(TOWN, 4), reserve);
  canvas.forRect(expand(BRIDGE, 4), reserve);
  canvas.forRect(expand(FORD, 3), reserve);
  const beginnerArea = MOB_AREAS.find((entry) => entry.name === BEGINNER_AREA_NAME)?.area;
  if (beginnerArea) canvas.forRect(expand(beginnerArea, 1), reserve);
  for (const post of SIGNPOSTS) canvas.forCircle(post.at.x, post.at.z, SIGNPOST_RESERVE_M, reserve);
  canvas.forRect(expand(PASTURE, 1.5), reserve);
  canvas.forRect(expand(CLEARING, 2), reserve);
  canvas.forRect(rect(0, 0, ZONE_SIZE_M, ZONE_SIZE_M), (index, x, z) => {
    if (
      x < 3 ||
      z < 3 ||
      x > ZONE_SIZE_M - 3 ||
      z > ZONE_SIZE_M - 3 ||
      distanceToPaths(x, z) <= PATH_HALF_WIDTH_M + PATH_CLEARANCE_M ||
      Math.abs(x - streamCentreX(z)) < STREAM_HALF_WIDTH_M + 3
    ) {
      reserve(index);
    }
  });
  for (const point of KEEP_FREE_POINTS) canvas.forCircle(point.x, point.z, 3, reserve);
  for (const [a, b] of KEEP_FREE_SEGMENTS) {
    canvas.forRect(
      rect(
        Math.min(a.x, b.x) - 2,
        Math.min(a.z, b.z) - 2,
        Math.max(a.x, b.x) + 2,
        Math.max(a.z, b.z) + 2,
      ),
      (index, x, z) => {
        if (distanceToSegment(x, z, a, b) <= 1.5) reserve(index);
      },
    );
  }
}

/**
 * M4.3: the ruined tower on the rocky slope. Its round footprint is blocked, the ground under and
 * around it becomes rock, and its square (plus a margin) is occupied so the scatter keeps clear.
 * Fails loudly when the spot is not free (layout edited into a path, the stream or the town).
 */
function placeRuinTower(canvas: Canvas, props: PropSpec[]): void {
  const { x, z, width, depth, height } = RUIN_TOWER;
  const half = Math.max(width, depth) / 2;
  if (!canvas.isFree(squareAround(x, z, half))) {
    throw new Error(`map-gen: ruin tower spot (${x}, ${z}) is not free`);
  }
  canvas.forCircle(x, z, half + 1.5, (index) => {
    canvas.ground[index] = GROUND_INDEX.rock;
  });
  canvas.forCircle(x, z, RUIN_TOWER_BLOCK_RADIUS_M, (index) => {
    canvas.blocked[index] = 1;
  });
  markOccupied(canvas, x, z, half + 1);
  props.push({ model: 'ruin_tower', x, z, width, depth, height });
}

/** Tree trunks block the 2 x 2 cells around the (half-metre aligned) tree position. */
function blockTrunk(canvas: Canvas, x: number, z: number): void {
  canvas.paint(rect(x - 0.5, z - 0.5, x + 0.5, z + 0.5), null, 1);
}

function markOccupied(canvas: Canvas, x: number, z: number, radius: number): void {
  canvas.forRect(rect(x - radius, z - radius, x + radius, z + radius), (index) => {
    canvas.occupied[index] = 1;
  });
}

const squareAround = (x: number, z: number, radius: number) =>
  rect(x - radius, z - radius, x + radius, z + radius);

/**
 * Jittered-grid scatter: one candidate per `spacing` square of `region` (3 random numbers each,
 * always drawn, so the stream stays aligned), kept with probability `chance(x, z)`.
 */
function scatter(
  rand: Rand,
  region: Rect,
  spacing: number,
  chance: (x: number, z: number) => number,
  place: (x: number, z: number) => void,
): void {
  for (let gz = region.z0; gz < region.z1; gz += spacing) {
    for (let gx = region.x0; gx < region.x1; gx += spacing) {
      const x = snapHalf(gx + rand() * spacing);
      const z = snapHalf(gz + rand() * spacing);
      const roll = rand();
      if (!inRect(region, x, z)) continue;
      if (roll < chance(x, z)) place(x, z);
    }
  }
}

function scatterNature(canvas: Canvas, props: PropSpec[], seed: number, noiseSeed: number): void {
  const clumpSeed = hashInts(noiseSeed, 21);
  const variety = stream(seed, 'variety');
  const rotation = () => Math.floor(variety() * 360);
  const scaleBetween = (min: number, max: number) => round2(min + variety() * (max - min));

  const tryTree = (x: number, z: number, model: PropModel, minScale: number, maxScale: number) => {
    if (!canvas.isFree(squareAround(x, z, 1.5))) return;
    blockTrunk(canvas, x, z);
    markOccupied(canvas, x, z, 1.5);
    props.push({ model, x, z, rotationDeg: rotation(), scale: scaleBetween(minScale, maxScale) });
  };
  const tryRock = (x: number, z: number, model: 'rock_large' | 'rock_small', scale: number) => {
    const radius = (model === 'rock_large' ? ROCK_LARGE_RADIUS_M : ROCK_SMALL_RADIUS_M) * scale;
    if (!canvas.isFree(squareAround(x, z, radius + 0.5))) return false;
    canvas.forCircle(x, z, radius, (index) => {
      canvas.blocked[index] = 1;
    });
    markOccupied(canvas, x, z, radius + 0.5);
    props.push({ model, x, z, rotationDeg: rotation(), scale });
    return true;
  };
  const tryBush = (x: number, z: number) => {
    if (!canvas.isFree(squareAround(x, z, 0.75))) return;
    markOccupied(canvas, x, z, 0.75);
    props.push({ model: 'bush', x, z, rotationDeg: rotation(), scale: scaleBetween(0.7, 1.25) });
  };
  const clump = (x: number, z: number) => valueNoise(clumpSeed, x, z, 22);

  // Rocky slope: outcrops of 1-3 boulders (fewer inside the mob area), then loose stones.
  const slopeArea = MOB_AREAS.find((entry) => entry.name === 'rocky_slope')?.area;
  const inSlopeArea = (x: number, z: number) => (slopeArea ? inRect(slopeArea, x, z) : false);
  const outcrops = stream(seed, 'outcrops');
  scatter(
    outcrops,
    ROCKY_SLOPE,
    13,
    (x, z) => edgeFade(ROCKY_SLOPE, x, z, 6) * (inSlopeArea(x, z) ? 0.25 : 0.6),
    (x, z) => {
      const count = 1 + Math.floor(outcrops() * 3);
      for (let i = 0; i < count; i++) {
        const ox = i === 0 ? 0 : snapHalf((outcrops() - 0.5) * 6);
        const oz = i === 0 ? 0 : snapHalf((outcrops() - 0.5) * 6);
        const scale = round2(0.8 + outcrops() * 0.7);
        if (tryRock(x + ox, z + oz, 'rock_large', scale)) {
          canvas.forCircle(x + ox, z + oz, ROCK_LARGE_RADIUS_M * scale + 1.5, (index) => {
            canvas.ground[index] = GROUND_INDEX.rock;
          });
        }
      }
    },
  );
  const stones = stream(seed, 'stones');
  scatter(
    stones,
    ROCKY_SLOPE,
    7,
    (x, z) => edgeFade(ROCKY_SLOPE, x, z, 4) * 0.35,
    (x, z) => {
      tryRock(x, z, 'rock_small', round2(0.7 + stones() * 0.7));
    },
  );
  scatter(
    stream(seed, 'slope-trees'),
    ROCKY_SLOPE,
    10,
    (x, z) => edgeFade(ROCKY_SLOPE, x, z, 4) * (inSlopeArea(x, z) ? 0.08 : 0.2),
    (x, z) => tryTree(x, z, 'tree_pine', 0.8, 1.15),
  );

  // Forest hollow: dense pines and oaks (clearing reserved), bushes under them.
  const forestTrees = stream(seed, 'forest-trees');
  scatter(
    forestTrees,
    FOREST,
    4,
    (x, z) => edgeFade(FOREST, x, z, 10) * (0.35 + 0.6 * clump(x, z)),
    (x, z) => tryTree(x, z, forestTrees() < 0.7 ? 'tree_pine' : 'tree_oak', 0.85, 1.35),
  );
  scatter(
    stream(seed, 'forest-bushes'),
    FOREST,
    6,
    (x, z) => edgeFade(FOREST, x, z, 6) * 0.45,
    tryBush,
  );

  // Fields east of the stream and the west meadow: scattered oaks, a few pines, rocks, bushes.
  for (const [tag, region, spacing, density] of [
    ['east', EAST_FIELDS, 12, 0.3],
    ['west', WEST_MEADOW, 11, 0.32],
  ] as const) {
    const trees = stream(seed, `${tag}-trees`);
    scatter(
      trees,
      region,
      spacing,
      (x, z) => density * (0.4 + clump(x, z)),
      (x, z) => tryTree(x, z, trees() < 0.8 ? 'tree_oak' : 'tree_pine', 0.9, 1.4),
    );
    const rocks = stream(seed, `${tag}-rocks`);
    scatter(
      rocks,
      region,
      14,
      () => 0.25,
      (x, z) => {
        if (rocks() < 0.2) tryRock(x, z, 'rock_large', round2(0.7 + rocks() * 0.4));
        else tryRock(x, z, 'rock_small', round2(0.7 + rocks() * 0.8));
      },
    );
    scatter(stream(seed, `${tag}-bushes`), region, 9, () => 0.3, tryBush);
  }

  // Sanity: the fixed keep-free points never get blocked by scatter (reserved), but the town
  // layout could be edited wrongly; fail loudly instead of writing a broken map.
  for (const point of KEEP_FREE_POINTS) {
    const index =
      Math.floor(point.z / MAP_CELL_SIZE_M) * COLS + Math.floor(point.x / MAP_CELL_SIZE_M);
    if (canvas.blocked[index])
      throw new Error(`map-gen: keep-free point (${point.x}, ${point.z}) is blocked`);
  }
}

// --- Tiled document ---------------------------------------------------------------------------------

function encodeLayer(gids: Uint32Array): string {
  const bytes = new Uint8Array(gids.length * 4);
  const view = new DataView(bytes.buffer);
  gids.forEach((gid, i) => view.setUint32(i * 4, gid, true));
  return Buffer.from(zlibDeflate(bytes)).toString('base64');
}

function buildTiledMap(canvas: Canvas, props: PropSpec[], seed: number): TiledMap {
  const groundGids = new Uint32Array(COLS * ROWS);
  const collisionGids = new Uint32Array(COLS * ROWS);
  for (let i = 0; i < groundGids.length; i++) {
    groundGids[i] = TERRAIN_FIRST_GID + (canvas.ground[i] as number);
    collisionGids[i] = canvas.blocked[i] ? COLLISION_GID : 0;
  }

  let nextObjectId = 1;
  const px = (metres: number) => Math.round(metres * PX_PER_M * 1000) / 1000;
  const spawnObjects: TiledObject[] = [
    {
      id: nextObjectId++,
      name: 'market_square',
      type: 'player_spawn',
      x: px(PLAYER_SPAWN.x),
      y: px(PLAYER_SPAWN.z),
      width: 0,
      height: 0,
      rotation: 0,
      point: true,
      visible: true,
    },
  ];
  const areaObjects: TiledObject[] = MOB_AREAS.map(({ name, area }) => ({
    id: nextObjectId++,
    name,
    type: 'mob_area',
    x: px(area.x0),
    y: px(area.z0),
    width: px(area.x1 - area.x0),
    height: px(area.z1 - area.z0),
    rotation: 0,
    visible: true,
  }));
  const propObjects: TiledObject[] = props.map((prop) => {
    const properties: TiledProperty[] = [];
    if (prop.labelKey !== undefined) {
      properties.push({ name: TILED_PROP_PROPERTIES.label, type: 'string', value: prop.labelKey });
    }
    if (prop.rotationDeg)
      properties.push(floatProperty(TILED_PROP_PROPERTIES.rotation, prop.rotationDeg));
    if (prop.scale !== undefined && prop.scale !== 1) {
      properties.push(floatProperty(TILED_PROP_PROPERTIES.scale, prop.scale));
    }
    if (prop.rect) {
      // Rectangle: the footprint gives width_m / depth_m.
      if (prop.height !== undefined)
        properties.push(floatProperty(TILED_PROP_PROPERTIES.height, prop.height));
      const width = prop.width ?? 1;
      const depth = prop.depth ?? 1;
      return {
        id: nextObjectId++,
        name: '',
        type: prop.model,
        x: px(prop.x - width / 2),
        y: px(prop.z - depth / 2),
        width: px(width),
        height: px(depth),
        rotation: 0,
        visible: true,
        ...(properties.length > 0 ? { properties } : {}),
      };
    }
    if (prop.width !== undefined)
      properties.push(floatProperty(TILED_PROP_PROPERTIES.width, round2(prop.width)));
    if (prop.depth !== undefined)
      properties.push(floatProperty(TILED_PROP_PROPERTIES.depth, round2(prop.depth)));
    if (prop.height !== undefined)
      properties.push(floatProperty(TILED_PROP_PROPERTIES.height, prop.height));
    return {
      id: nextObjectId++,
      name: '',
      type: prop.model,
      x: px(prop.x),
      y: px(prop.z),
      width: 0,
      height: 0,
      rotation: 0,
      point: true,
      visible: true,
      ...(properties.length > 0 ? { properties } : {}),
    };
  });

  const tileLayer = (id: number, name: string, gids: Uint32Array, extra: object) => ({
    id,
    name,
    type: 'tilelayer' as const,
    width: COLS,
    height: ROWS,
    x: 0,
    y: 0,
    opacity: 1,
    visible: true,
    encoding: 'base64' as const,
    compression: 'zlib' as const,
    data: encodeLayer(gids),
    ...extra,
  });
  const objectLayer = (id: number, name: string, objects: TiledObject[]) => ({
    id,
    name,
    type: 'objectgroup' as const,
    draworder: 'topdown',
    x: 0,
    y: 0,
    opacity: 1,
    visible: true,
    objects,
  });

  return {
    type: 'map',
    version: '1.10',
    tiledversion: '1.11.2',
    orientation: 'orthogonal',
    renderorder: 'right-down',
    infinite: false,
    compressionlevel: -1,
    width: COLS,
    height: ROWS,
    tilewidth: TILE_PX,
    tileheight: TILE_PX,
    nextlayerid: 6,
    nextobjectid: nextObjectId,
    properties: [
      { name: TILED_CELL_SIZE_PROPERTY, type: 'float', value: MAP_CELL_SIZE_M },
      {
        name: 'generator',
        type: 'string',
        value: `tools/map-gen (pnpm map:generate), seed ${seed}`,
      },
      { name: 'zone', type: 'string', value: 'zone.greenhollow' },
    ],
    tilesets: [
      {
        firstgid: TERRAIN_FIRST_GID,
        name: 'terrain',
        image: TERRAIN_IMAGE,
        imagewidth: TILE_PX * GROUND_TYPES.length,
        imageheight: TILE_PX,
        tilewidth: TILE_PX,
        tileheight: TILE_PX,
        tilecount: GROUND_TYPES.length,
        columns: GROUND_TYPES.length,
        margin: 0,
        spacing: 0,
        tiles: GROUND_TYPES.map((type, id) => ({
          id,
          properties: [{ name: TILED_GROUND_PROPERTY, type: 'string', value: type }],
        })),
      },
      {
        firstgid: COLLISION_GID,
        name: 'collision',
        image: COLLISION_IMAGE,
        imagewidth: TILE_PX,
        imageheight: TILE_PX,
        tilewidth: TILE_PX,
        tileheight: TILE_PX,
        tilecount: 1,
        columns: 1,
        margin: 0,
        spacing: 0,
      },
    ],
    layers: [
      tileLayer(1, TILED_LAYERS.ground, groundGids, {}),
      tileLayer(2, TILED_LAYERS.collision, collisionGids, { opacity: 0.5 }),
      objectLayer(3, TILED_LAYERS.spawns, spawnObjects),
      objectLayer(4, TILED_LAYERS.areas, areaObjects),
      objectLayer(5, TILED_LAYERS.props, propObjects),
    ],
  };
}

/** Alphabetical keys at every level (what Tiled writes), arrays keep their order. */
function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value === null || typeof value !== 'object') return value;
  const record = value as Record<string, unknown>;
  return Object.fromEntries(
    Object.keys(record)
      .sort()
      .map((key) => [key, sortKeys(record[key])]),
  );
}

// --- tileset images -----------------------------------------------------------------------------------

const darker = ([r, g, b, a]: Rgba, factor: number): Rgba => [
  Math.round(r * factor),
  Math.round(g * factor),
  Math.round(b * factor),
  a,
];

function terrainTilesetImage(): Uint8Array {
  const image = createImage(TILE_PX * GROUND_TYPES.length, TILE_PX);
  GROUND_TYPES.forEach((type, tile) => {
    const fill = TERRAIN_COLORS[type];
    const edge = darker(fill, 0.8);
    for (let y = 0; y < TILE_PX; y++) {
      for (let x = 0; x < TILE_PX; x++) {
        const border = x === 0 || y === 0 || x === TILE_PX - 1 || y === TILE_PX - 1;
        setPixel(image, tile * TILE_PX + x, y, border ? edge : fill);
      }
    }
  });
  return encodePng(image);
}

function collisionTileImage(): Uint8Array {
  const image = createImage(TILE_PX, TILE_PX);
  for (let y = 0; y < TILE_PX; y++) {
    for (let x = 0; x < TILE_PX; x++) {
      const cross = x === y || x === TILE_PX - 1 - y;
      const border = x === 0 || y === 0 || x === TILE_PX - 1 || y === TILE_PX - 1;
      setPixel(image, x, y, cross || border ? [200, 20, 20, 230] : [230, 40, 40, 110]);
    }
  }
  return encodePng(image);
}
