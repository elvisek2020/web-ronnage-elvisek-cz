/**
 * Deterministic generator of the zone map `zone.greenhollow` ("Lipovské pomezí", 1024 × 1024 m
 * since M6.2, 1024 × 1536 m since M6.3, 1024 × 2048 m since P1): a Tiled map (content/maps/greenhollow.tmj), its tileset images and the height
 * field (greenhollow.height.png). The old valley window 0–256 m ("Zelená úžlabina") is drawn by
 * the M2–M5.1 pipeline below with its own constants (./layout, docs/milestones/M2.md §4.4) and
 * stays byte-identical except the three exceptions of docs/milestones/M6.2.md §3.1
 * (`applyValleyExceptions`, since the hills of ./rim-hills with its whole eastern and southern border) and the railings of its bridge (M6.4); the nine new regions come from ./world (layout ./world-layout,
 * heights ./heights). File format: M2.md §4.2 (`TiledMapSchema` in @ronnage/content-build).
 * M6.3 (docs/milestones/M6.3.md §4, ADR 0052): that whole pipeline is the frozen NORTH block; the
 * strip z ≥ 1024 m comes from ./south (layout ./south-layout, ./south-town, heights
 * ./south-heights), which gets copies and may touch the north only in the corridor of an open pass.
 * Editing conventions: docs/maps.md.
 *
 * Pure: the same seed gives byte-identical files (own seeded PRNG, own deflate encoder, no Date /
 * Math.random, no I/O; src/cli.ts writes the files).
 */
import {
  TILED_BIOME_LAYER,
  TILED_BIOME_PROPERTY,
  TILED_CELL_SIZE_PROPERTY,
  TILED_FLOOR_CLASS,
  TILED_FLOOR_LAYER,
  TILED_FLOOR_PROPERTIES,
  TILED_GROUND_PROPERTY,
  TILED_LAYERS,
  TILED_PROP_PROPERTIES,
  type TiledMap,
  type TiledObject,
  type TiledProperty,
} from '@ronnage/content-build';
import {
  BIOMES,
  GROUND_TYPES,
  MAP_CELL_SIZE_M,
  type Biome,
  type GroundType,
  type PropModel,
} from '@ronnage/content-schema';
import { CASTLE_FLOORS } from '@ronnage/shared';
import { ashCampProps } from './ash-camps';
import { placeCampStore } from './camp-store';
import { placeCastle } from './castle';
import { watchTopProps } from './watch-top';
import { Canvas, COLS, distanceToSegment, expand, GROUND_INDEX, inRect } from './canvas';
import { deckPart } from './decks';
import { zlibDeflate } from './deflate';
import { buildHeights, HEIGHT_SAMPLES, type HeightResult } from './heights';
import { extendSouth, type SouthResult } from './south';
import { SOUTH_MOB_AREAS } from './south-layout';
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
  VALLEY_SIZE_M,
  WEST_MEADOW,
  type Point,
  type Rect,
} from './layout';
import { createImage, encodeGrey16Png, encodePng, setPixel, type Rgba } from './png';
import { fbm, hashInts, stream, valueNoise, type Rand } from './random';
import { TIDE_Z0 } from './tide-layout';
import { placeTotems } from './totems';
import { paintWorld, type PropSpec, type WorldPaintResult } from './world';
import {
  ROAD_HALF_WIDTH_M,
  ROADS,
  VALLEY_SIGNPOSTS,
  WAYSTONE_BLOCK_RADIUS_M,
  WAYSTONES,
  WORLD_MOB_AREAS,
} from './world-layout';

export * from './layout';
export * from './world-layout';
export * from './south-layout';
export * from './south-town';
export * from './pass-roads';
export type { SouthRoad, SouthSpawnCircle } from './south-types';
export * from './west-layout';
export * from './east-layout';
export { FAME_TOTEMS } from './totems';
export { ASH_CAMPS, ASH_PAIR_RADIUS_M, SLEEPING_ARCH } from './ash-camps';
export { CAMP_STORE } from './camp-store';
export { castleProps } from './castle';
export { WATCH_ARRIVALS, WATCH_TOP, watchTopProps } from './watch-top';
export { CHANGED_LAND, RIM_HILLS } from './rim-hills';
export * from './tide-layout';
export * from './tide-plan';
export { VIGIL_CAMPS, VIGIL_PAIR_RADIUS_M } from './vigil-camps';
export { TIDE_STANDS } from './tide';
export {
  CHAIN_LINKS,
  TIDE_CHAIN,
  TIDE_GULLIES,
  TIDE_SEA_M,
  tideShape,
  type TideShape,
} from './tide-shape';
export {
  BORDER_HILLS,
  borderHillAdd,
  eastBorder,
  HILLS_Z,
  JOIN_Z0,
  westBorder,
} from './border-hills';
export { coastRegionAt, JOIN_BAND_Z, landBiomeAt, pastJoin } from './join-land';
export { deckPart, inPropFrame, isTurnedDeck, settleDecks } from './decks';
export { type HeightSamples, type SouthResult } from './south';
export { buildHeights, HEIGHT_SAMPLES, HEIGHT_SPACING_M, quadSlope, ROAD_GRADE } from './heights';
export { biomeAtPoint, floodFrom, scatterFootprint, scatterLookup, type PropSpec } from './world';
export { Canvas, COLS, ROWS } from './canvas';

export interface GeneratedFile {
  /** Path relative to content/maps, e.g. `greenhollow.tmj` or `terrain.png`. */
  path: string;
  contents: Uint8Array;
}

export interface GeneratedMap {
  /** The Tiled document (written as JSON to `greenhollow.tmj`). */
  map: TiledMap;
  /** Every file to write under content/maps (the .tmj, the tileset PNGs, the height PNG). */
  files: GeneratedFile[];
  /** M6.2: the final canvas (tests and tools read it; not written anywhere). M6.3: whole zone. */
  canvas: Canvas;
  /** M6.3: the frozen north block as the old pipeline drew it (2048 rows, before ./south). */
  north: Canvas;
  /** M6.2: heights, river and road profiles of the north block (257 × 257 samples). */
  heights: HeightResult;
  /** M6.2: scatter instances, pocket count and props of the north regions. */
  world: WorldPaintResult;
  /** M6.3: the coast: the written height field (257 × 513), scatter and props of the south, those of the shoals (P1). */
  south: SouthResult;
  /** M6.2: props removed from the valley window by the road extensions (§3.1 exception 2). */
  removedValleyProps: number;
  /** Props of the old valley (Lipovec, its bridge and fences) as written. */
  valleyProps: PropSpec[];
  /** The totems of the hall of fame (./totems). */
  totems: PropSpec[];
  /** R2.2: camps of the Popeláři and the arch at Černá Hláska (./ash-camps). */
  ashCamps: PropSpec[];
  /** R2.3: the wagons at the west gate of the camp U Hlásky (./camp-store). */
  campStore: PropSpec[];
  /** R2.4: bowl, arch and columns on the top of Černá Hláska, (./watch-top). */
  watchTop: PropSpec[];
  /** H1: ward, garden, well and lime tree of the castle (./castle); its walls are drawn by the client. */
  castle: PropSpec[];
  /** The whole land as it was finished before the castle (heights: `heights.bare`): the tests hold it to the older releases. */
  bare: { ground: Uint8Array; blocked: Uint8Array };
}

export const DEFAULT_SEED = 20261221;
export const MAP_FILE = 'greenhollow.tmj';
export const TERRAIN_IMAGE = 'terrain.png';
export const COLLISION_IMAGE = 'collision.png';
/** M6.2: tileset image of the biome layer (editor colours). */
export const BIOME_IMAGE = 'biome.png';
/** M6.2: 16-bit height field next to the map (`<map>.height.png`, ADR 0039). */
export const HEIGHT_IMAGE = 'greenhollow.height.png';
/** Editor pixels per tile (display only; metres = px / TILE_PX * MAP_CELL_SIZE_M). */
export const TILE_PX = 16;
const PX_PER_M = TILE_PX / MAP_CELL_SIZE_M;

/** First gid of the terrain tileset (tile id i = GROUND_TYPES[i]) and of the collision tile. */
export const TERRAIN_FIRST_GID = 1;
export const COLLISION_GID = TERRAIN_FIRST_GID + GROUND_TYPES.length;
/** M6.2: first gid of the biome tileset (tile id i = BIOMES[i]). */
export const BIOME_FIRST_GID = COLLISION_GID + 1;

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
  // M6.2 (docs/milestones/M6.2.md §3.5), editor colours only.
  sand: [206, 186, 138, 255],
  mud: [94, 75, 53, 255],
  heath: [125, 95, 128, 255],
  boardwalk: [127, 98, 67, 255],
  ash: [119, 114, 108, 255],
  ember: [150, 52, 26, 255],
  snow: [233, 238, 242, 255],
  // M6.3.
  field: [202, 170, 84, 255],
  salt: [240, 236, 224, 255],
  // P1.
  tideflat: [188, 190, 160, 255],
  gully: [110, 140, 140, 255],
};

/** Editor colours of the biome tiles (display only). */
const BIOME_COLORS: Record<Biome, Rgba> = {
  valley: [120, 170, 90, 255],
  glades: [170, 196, 96, 255],
  heath: [150, 110, 150, 255],
  lake: [90, 160, 190, 255],
  marsh: [110, 130, 100, 255],
  dusk_forest: [40, 90, 70, 255],
  alder_wood: [60, 70, 50, 255],
  highland: [160, 150, 130, 255],
  barrow_vale: [180, 190, 150, 255],
  ash_waste: [130, 90, 70, 255],
  harbor_vale: [206, 196, 110, 255],
  salt_flats: [214, 208, 186, 255],
  crow_cliffs: [104, 116, 124, 255],
  tide_flats: [170, 200, 190, 255],
};

// --- old valley helpers (M2–M5.1) -----------------------------------------------------------------

function distanceToPaths(x: number, z: number): number {
  let best = Infinity;
  for (const path of PATHS) {
    for (let i = 0; i + 1 < path.length; i++) {
      best = Math.min(best, distanceToSegment(x, z, path[i] as Point, path[i + 1] as Point));
    }
  }
  return best;
}

/** 0 at the rect edge (or outside), 1 at `fade` metres inside. */
function edgeFade(area: Rect, x: number, z: number, fade: number): number {
  const inside = Math.min(x - area.x0, area.x1 - x, z - area.z0, area.z1 - z);
  return Math.max(0, Math.min(1, inside / fade));
}
const isWater = (x: number, z: number) => Math.abs(x - streamCentreX(z)) < STREAM_HALF_WIDTH_M;
const snapHalf = (value: number) => Math.round(value / MAP_CELL_SIZE_M) * MAP_CELL_SIZE_M;
const round2 = (value: number) => Math.round(value * 100) / 100;

// --- props -------------------------------------------------------------------------------------------

function floatProperty(name: string, value: number): TiledProperty {
  return { name, type: 'float', value };
}

// --- generator ------------------------------------------------------------------------------------

export interface GenerateOptions {
  /** Return a map even when the world checks fail (debugging only; `world.problems` lists them). */
  lenient?: boolean;
}

/** Same seed => byte-identical files (seeded PRNG, no Date / Math.random). */
export function generateGreenhollow(
  seed = DEFAULT_SEED,
  options: GenerateOptions = {},
): GeneratedMap {
  const north = new Canvas();
  const canvas = north;
  const props: PropSpec[] = [];
  const noiseSeed = hashInts(seed, 1);

  // The M2–M5.1 valley window (unchanged order and random streams).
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

  // M6.2: the three allowed exceptions inside the window (M6.4: and the railings), then the new regions.
  const removedValleyProps = applyValleyExceptions(canvas, props);
  closeValleyRailings(canvas);
  const valleyProps = props.slice();
  const heights = buildHeights(seed);
  const world = paintWorld(canvas, seed, heights);
  if (world.problems.length > 0 && !options.lenient) {
    throw new Error(`map-gen world checks failed:\n  ${world.problems.slice(0, 40).join('\n  ')}`);
  }
  props.push(...world.props);

  // M6.3: the frozen north is copied into the whole zone, then the coast is painted.
  const south = extendSouth(north, heights, seed);
  if (south.problems.length > 0 && !options.lenient) {
    throw new Error(`map-gen coast checks failed:\n  ${south.problems.slice(0, 40).join('\n  ')}`);
  }
  props.push(...south.props);
  // Last of all, in both canvases of the old land: no other prop, cell or random number depends on them.
  const totems = placeTotems([south.canvas, north], PLAYER_SPAWN);
  const older = totems.filter(({ z }) => z < TIDE_Z0);
  props.push(...older);
  // R2.2: their cells were closed with the old land, the props come last, so no older one changes its number.
  const ashCamps = ashCampProps();
  props.push(...ashCamps);
  // R2.3: behind everything older, for the same reason.
  const campStore = placeCampStore([south.canvas, north], PLAYER_SPAWN);
  props.push(...campStore);
  // R2.4: closed with the old land as the camps were, props at the very end.
  const watchTop = watchTopProps();
  props.push(...watchTop);
  // P1: the shoals were painted with the coast, their props stand behind everything older.
  props.push(...south.tideProps, ...totems.slice(older.length));
  // H1: the last step of all, over the finished land.
  const bare = { ground: south.canvas.ground.slice(), blocked: south.canvas.blocked.slice() };
  const castle = placeCastle([south.canvas, north], heights.grid, PLAYER_SPAWN);
  props.push(...castle);

  const map = buildTiledMap(south.canvas, props, seed);
  // One space per level: the props are most of the text (docs/maps.md, size of the file).
  const json = `${JSON.stringify(sortKeys(map), null, 1)}\n`;
  return {
    map,
    canvas: south.canvas,
    north,
    heights,
    world,
    south,
    removedValleyProps,
    valleyProps,
    totems,
    ashCamps,
    campStore,
    watchTop,
    castle,
    bare,
    files: [
      { path: MAP_FILE, contents: new TextEncoder().encode(json) },
      { path: TERRAIN_IMAGE, contents: terrainTilesetImage() },
      { path: COLLISION_IMAGE, contents: collisionTileImage() },
      { path: BIOME_IMAGE, contents: biomeTilesetImage() },
      {
        path: HEIGHT_IMAGE,
        contents: encodeGrey16Png(HEIGHT_SAMPLES, south.field.rows, south.field.samples),
      },
    ],
  };
}

/** Scatter props of the old window that a road extension may remove (§3.1 exception 2). */
const VALLEY_SCATTER_MODELS = new Set<PropModel>([
  'tree_pine',
  'tree_oak',
  'rock_large',
  'rock_small',
  'bush',
]);

/** Footprint radius of an old scatter prop (trunk 0.5, rocks by scale, bush 0.75 visual). */
function valleyPropRadius(prop: PropSpec): number {
  const scale = prop.scale ?? 1;
  if (prop.model === 'rock_large') return ROCK_LARGE_RADIUS_M * scale;
  if (prop.model === 'rock_small') return ROCK_SMALL_RADIUS_M * scale;
  if (prop.model === 'bush') return 0.75;
  return 0.75;
}

/** The valley window parts of the M6.2 roads (gate trail, crossroads -> gate, clearing -> cut). */
export const VALLEY_ROAD_EXTENSIONS: readonly (readonly Point[])[] = ROADS.filter((road) =>
  ['trade_valley', 'forest_cut', 'linden_trail'].includes(road.id),
).map((road) => road.points.filter((p) => p.x <= VALLEY_SIZE_M && p.z <= VALLEY_SIZE_M));

/**
 * The border ring of the valley opens on its eastern and southern side: at three passes since M6.2 (§3.1), all along
 * since the ridges behind it became hills (./rim-hills). In the north and the west the world ends.
 */
export const VALLEY_BORDER_OPENINGS: readonly Rect[] = [
  rect(VALLEY_SIZE_M - BORDER_M, BORDER_M, VALLEY_SIZE_M, VALLEY_SIZE_M),
  rect(BORDER_M, VALLEY_SIZE_M - BORDER_M, VALLEY_SIZE_M, VALLEY_SIZE_M),
];

function distanceToPolyline(points: readonly Point[], x: number, z: number): number {
  let best = Infinity;
  for (let i = 0; i + 1 < points.length; i++) {
    best = Math.min(best, distanceToSegment(x, z, points[i] as Point, points[i + 1] as Point));
  }
  return best;
}

/** The fourth exception (M6.4 §5): the railings of the bridge of Lipovec close like those of every other bridge. */
function closeValleyRailings(canvas: Canvas): void {
  const deck: PropSpec = {
    model: 'bridge',
    x: (BRIDGE.x0 + BRIDGE.x1) / 2,
    z: (BRIDGE.z0 + BRIDGE.z1) / 2,
    width: BRIDGE.x1 - BRIDGE.x0,
    depth: BRIDGE.z1 - BRIDGE.z0,
  };
  canvas.forRect(BRIDGE, (index, x, z) => {
    if (deckPart(deck, x, z) === 'railing') canvas.blocked[index] = 1;
  });
}

/**
 * The only changes inside the old window (docs/milestones/M6.2.md §3.1): (1) the open eastern and southern side of the
 * border ring, (2) dirt road extensions to the passes (they only remove scatter,
 * so cells only become walkable), (3) the Lipovec waystone at the market and new signpost boards
 * at S4 and the passes. Returns how many scatter props the roads removed.
 */
function applyValleyExceptions(canvas: Canvas, props: PropSpec[]): number {
  const clearance = ROAD_HALF_WIDTH_M + 1;
  let removed = 0;
  for (let i = props.length - 1; i >= 0; i--) {
    const prop = props[i] as PropSpec;
    if (!VALLEY_SCATTER_MODELS.has(prop.model)) continue;
    const radius = valleyPropRadius(prop);
    const near = VALLEY_ROAD_EXTENSIONS.some(
      (points) => distanceToPolyline(points, prop.x, prop.z) < clearance + radius,
    );
    if (!near) continue;
    // Revert the footprint the old scatter blocked (trees 2 x 2 cells, rocks their disc).
    if (prop.model === 'tree_pine' || prop.model === 'tree_oak') {
      canvas.paint(rect(prop.x - 0.5, prop.z - 0.5, prop.x + 0.5, prop.z + 0.5), null, 0);
    } else if (prop.model !== 'bush') {
      canvas.forCircle(prop.x, prop.z, radius, (index) => {
        canvas.blocked[index] = 0;
      });
    }
    props.splice(i, 1);
    removed++;
  }
  for (const points of VALLEY_ROAD_EXTENSIONS) {
    canvas.forRect(rect(0, 0, VALLEY_SIZE_M, VALLEY_SIZE_M), (index, x, z) => {
      if (distanceToPolyline(points, x, z) > ROAD_HALF_WIDTH_M) return;
      const ground = canvas.ground[index] as number;
      if (
        ground === GROUND_INDEX.water ||
        ground === GROUND_INDEX.cobble ||
        ground === GROUND_INDEX.bridge ||
        ground === GROUND_INDEX.ford
      ) {
        return;
      }
      canvas.ground[index] = GROUND_INDEX.dirt;
    });
  }
  for (const opening of VALLEY_BORDER_OPENINGS) {
    canvas.forRect(opening, (index, x, z) => {
      if (canvas.ground[index] === GROUND_INDEX.water) return;
      // The stream keeps flowing through the south opening (the old ring was painted over it).
      if (isWater(x, z)) {
        canvas.ground[index] = GROUND_INDEX.water;
        canvas.blocked[index] = 1;
        return;
      }
      const onRoad = VALLEY_ROAD_EXTENSIONS.some(
        (points) => distanceToPolyline(points, x, z) <= ROAD_HALF_WIDTH_M,
      );
      canvas.ground[index] = onRoad ? GROUND_INDEX.dirt : GROUND_INDEX.grass;
      canvas.blocked[index] = 0;
    });
  }
  // Road cells inside the window must be walkable (nothing but removed scatter blocked them).
  for (const points of VALLEY_ROAD_EXTENSIONS) {
    canvas.forRect(rect(0, 0, VALLEY_SIZE_M, VALLEY_SIZE_M), (index, x, z) => {
      if (distanceToPolyline(points, x, z) > ROAD_HALF_WIDTH_M - 0.5) return;
      if (canvas.blocked[index] && canvas.ground[index] !== GROUND_INDEX.water) {
        throw new Error(`map-gen: valley road extension blocked at (${x}, ${z})`);
      }
    });
  }
  const lipovec = WAYSTONES.find((stone) => stone.id === 'lipovec');
  if (lipovec) {
    canvas.forCircle(lipovec.x, lipovec.z, WAYSTONE_BLOCK_RADIUS_M, (index) => {
      canvas.blocked[index] = 1;
    });
    props.push({ model: 'waystone', x: lipovec.x, z: lipovec.z, rotationDeg: 90 });
  }
  for (const post of VALLEY_SIGNPOSTS) {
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
  return removed;
}

function paintNaturalGround(canvas: Canvas, noiseSeed: number): void {
  const forestSeed = hashInts(noiseSeed, 11);
  const rockSeed = hashInts(noiseSeed, 12);
  const meadowSeed = hashInts(noiseSeed, 13);
  canvas.forWindow((index, x, z) => {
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
  canvas.forWindow((index, x, z) => {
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
  canvas.forWindow((index, x, z) => {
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
  const s = VALLEY_SIZE_M;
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
  canvas.forRect(rect(0, 0, VALLEY_SIZE_M, VALLEY_SIZE_M), (index, x, z) => {
    if (
      x < 3 ||
      z < 3 ||
      x > VALLEY_SIZE_M - 3 ||
      z > VALLEY_SIZE_M - 3 ||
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
  const { rows } = canvas;
  const groundGids = new Uint32Array(COLS * rows);
  const collisionGids = new Uint32Array(COLS * rows);
  const biomeGids = new Uint32Array(COLS * rows);
  for (let i = 0; i < groundGids.length; i++) {
    groundGids[i] = TERRAIN_FIRST_GID + (canvas.ground[i] as number);
    collisionGids[i] = canvas.blocked[i] ? COLLISION_GID : 0;
    biomeGids[i] = BIOME_FIRST_GID + (canvas.biome[i] as number);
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
  const areaObjects: TiledObject[] = [...MOB_AREAS, ...WORLD_MOB_AREAS, ...SOUTH_MOB_AREAS].map(
    ({ name, area }) => ({
      id: nextObjectId++,
      name,
      type: 'mob_area',
      x: px(area.x0),
      y: px(area.z0),
      width: px(area.x1 - area.x0),
      height: px(area.z1 - area.z0),
      rotation: 0,
      visible: true,
    }),
  );
  const floorObjects: TiledObject[] = CASTLE_FLOORS.map((floor) => {
    const name = TILED_FLOOR_PROPERTIES;
    return {
      ...{ id: 0, name: '', type: TILED_FLOOR_CLASS, rotation: 0, visible: true },
      ...{ x: px(floor.x), y: px(floor.z), width: px(floor.width), height: px(floor.depth) },
      properties: [
        ...(floor.ramp
          ? [
              { name: name.axis, type: 'string' as const, value: floor.ramp.axis },
              floatProperty(name.to, round2(floor.ramp.to)),
            ]
          : []),
        ...(floor.room ? [{ name: name.room, type: 'string' as const, value: floor.room }] : []),
        floatProperty(name.y, round2(floor.y)),
      ],
    };
  });
  const propObjects: TiledObject[] = props.map((prop) => {
    const properties: TiledProperty[] = [];
    if (prop.labelKey !== undefined) {
      properties.push({ name: TILED_PROP_PROPERTIES.label, type: 'string', value: prop.labelKey });
    }
    if (prop.style !== undefined) {
      properties.push({ name: TILED_PROP_PROPERTIES.style, type: 'string', value: prop.style });
    }
    if (prop.storeys !== undefined) {
      properties.push({ name: TILED_PROP_PROPERTIES.storeys, type: 'int', value: prop.storeys });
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

  // H1: numbered after the props, so the ids of these did not move.
  for (const floor of floorObjects) floor.id = nextObjectId++;

  const tileLayer = (id: number, name: string, gids: Uint32Array, extra: object) => ({
    id,
    name,
    type: 'tilelayer' as const,
    width: COLS,
    height: rows,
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
    height: rows,
    tilewidth: TILE_PX,
    tileheight: TILE_PX,
    nextlayerid: 8,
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
      {
        firstgid: BIOME_FIRST_GID,
        name: 'biome',
        image: BIOME_IMAGE,
        imagewidth: TILE_PX * BIOMES.length,
        imageheight: TILE_PX,
        tilewidth: TILE_PX,
        tileheight: TILE_PX,
        tilecount: BIOMES.length,
        columns: BIOMES.length,
        margin: 0,
        spacing: 0,
        tiles: BIOMES.map((biome, id) => ({
          id,
          properties: [{ name: TILED_BIOME_PROPERTY, type: 'string', value: biome }],
        })),
      },
    ],
    layers: [
      tileLayer(1, TILED_LAYERS.ground, groundGids, {}),
      tileLayer(2, TILED_LAYERS.collision, collisionGids, { opacity: 0.5 }),
      tileLayer(6, TILED_BIOME_LAYER, biomeGids, { opacity: 0.35, visible: false }),
      objectLayer(3, TILED_LAYERS.spawns, spawnObjects),
      objectLayer(4, TILED_LAYERS.areas, areaObjects),
      objectLayer(5, TILED_LAYERS.props, propObjects),
      objectLayer(7, TILED_FLOOR_LAYER, floorObjects),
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

function biomeTilesetImage(): Uint8Array {
  const image = createImage(TILE_PX * BIOMES.length, TILE_PX);
  BIOMES.forEach((biome, tile) => {
    const fill = BIOME_COLORS[biome];
    const edge = darker(fill, 0.75);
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
