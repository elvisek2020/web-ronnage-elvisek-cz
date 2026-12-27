/**
 * M6.3 painter of the southern coast (docs/milestones/M6.3.md §4, ADR 0052), since M6.4 over its whole width. Gets the finished
 * old land, copies it into a canvas of `ZONE_ROWS` rows (equal columns, so one `set()` per array) and paints z ≥ 1024.
 * It never touches a cell north of that line: the hills between both and the roads through them belong to both halves
 * (./border-hills, ./pass-roads).
 *
 * Order (§4.3): biomes → natural ground → sea → river → ford → fields → town → west and east → roads → bridge → stones →
 * landmarks → outskirts and dressing → the shoals south of them (./tide) → signposts → slope rule → scatter → pockets → verification.
 * Open land lives in ./south-land, the small props of the town in ./south-dressing, Slaniska in ./west, Vraní útesy in ./east.
 */
import { MAP_CELL_SIZE_M, MAX_WALKABLE_SLOPE } from '@ronnage/content-schema';
import { SCATTER_CELL_M, SCATTER_SEED, scatterCell, type ScatterInstance } from '@ronnage/shared';
import {
  Canvas,
  cellCentre,
  COLS,
  distanceToRect,
  distanceToSegment,
  expand,
  GROUND_INDEX,
  inRect,
  pointAt,
  polylineLength,
} from './canvas';
import { HEIGHT_SPACING_M, type HeightResult } from './heights';
import { FLOOD_STARTS } from './flood-starts';
import { rect, signRotationDeg, type Point } from './layout';
import { valueNoise } from './random';
import { ROCK_SLOPE, rockFray, slopeAt, WALK_SLOPE } from './slope-rule';
import { build, placeBuilding } from './place-building';
import { createSouthCtx, disc, facingDeg, round2, type SouthCtx } from './south-canvas';
import { dressTown, paintYards, RAMPART_GARDEN, TEMPLE_GARDEN } from './south-dressing';
import { buildZoneHeights, sampleSlope } from './south-heights';
import type { HeightSamples } from './south-types';
import {
  dressOutskirts,
  paintBiomes,
  paintFields,
  paintFord,
  paintNaturalGround,
  paintRiver,
  paintRoads,
  placeBridge,
  plantFields,
} from './south-land';
import { dressMeadows } from './south-meadows';
import { dressRing } from './south-ring';
import { blockMasonry, blockSolids, openPorches } from './south-solid';
import { dressWaters } from './south-waters';
import {
  OPEN_QUAD_SLOPE,
  SILVER_FALLS,
  SOUTH_MOB_AREAS,
  SOUTH_RESPAWN_POINTS,
  SOUTH_ROADS,
  SOUTH_SIGNPOSTS,
  SOUTH_SPAWN_CIRCLES,
  SOUTH_WAYSTONES,
  SOUTH_Z0,
  ZONE_DEPTH_M,
  ZONE_ROWS,
  ZONE_WIDTH_M,
} from './south-layout';
import { southSeed, southShape } from './south-shape';
import {
  BOATS,
  buildingSize,
  FOUNTAIN,
  FRONT_DIR,
  insideWalls,
  LIGHTHOUSE,
  OUTSKIRT_BUILDINGS,
  PIER_END_Z,
  PIER_HALF_WIDTH_M,
  PIERS_X,
  QUAY_EDGE_Z,
  SOUTH_NPC_POINTS,
  SOUTH_QUEST_POINTS,
  TOWN_GATES,
  TOWN_HOUSES,
  TOWN_SHEDS,
  TOWN_SPECIAL,
  TOWN_STALLS,
  TOWN_STREETS,
  TOWN_TOWER_HEIGHT_M,
  TOWN_TOWER_RADIUS_M,
  TOWN_TOWERS,
  TOWN_WALL_HEIGHT_M,
  TOWN_WALL_LINES,
  TOWN_WALL_THICKNESS_M,
  WINDMILL,
} from './south-town';
import { floodFrom, scatterFootprint, scatterLookup, type PropSpec } from './world';
import { dressEast, paintEast } from './east';
import { dressTide, openPier, paintTide, verifyTide } from './tide';
import { TIDE_FIND_PLACES, TIDE_WAYSTONES, TIDE_Z0 } from './tide-layout';
import { tideShape } from './tide-shape';
import { dressWest, paintWest } from './west';
import { WAYSTONE_BLOCK_RADIUS_M } from './world-layout';

export type { HeightSamples } from './south-types';

export interface SouthResult {
  /** The whole zone (north copy + coast), `ZONE_ROWS` rows. */
  canvas: Canvas;
  /** The written height field (257 × 385 samples). */
  field: HeightSamples;
  /** Scatter instances of the coast (their trunks are blocked). */
  scatter: ScatterInstance[];
  /** Props of the coast, appended after every prop of the north. */
  props: PropSpec[];
  /** P1: props of Odlivové mělčiny, the very last ones of the map (./tide). */
  tideProps: PropSpec[];
  /** Cells of the coast blocked because nobody can reach them. */
  pocketCells: number;
  /** Broken MUSTs (empty = fine). */
  problems: string[];
}

const G = GROUND_INDEX;
const TOWN_CENTRE: Point = { x: 526, z: 1318 };
const SPAWN: Point = { x: 60, z: 140 };
/** The paving of a street reaches this far beyond its rect (setbacks and corners of the fronts, m). */
const STREET_APRON_M = 2.6;
/** Length of the ramp from the quay to the pier deck. */
const PIER_RAMP_M = 8;
/** Top of the pier planks above the field (figures stand on the field). */
const PIER_PLANKS_M = 0.1;
/** Thickness of the masonry around the piers (covers their blocked footing of one metre). */
const PIER_WALL_M = 1.1;
/** How far the foot of a town wall and of a round tower stands out of its plan (m). */
const WALL_FOOT_M = 0.4;
const TOWER_FOOT_M = 0.25;
/** Largest pocket (cells) that may close inside the walls: 1 m². */
const MAX_TOWN_POCKET_CELLS = 4;

export function extendSouth(north: Canvas, heights: HeightResult, seed: number): SouthResult {
  const canvas = new Canvas(ZONE_ROWS);
  canvas.ground.set(north.ground);
  canvas.blocked.set(north.blocked);
  canvas.reserved.set(north.reserved);
  canvas.occupied.set(north.occupied);
  canvas.biome.set(north.biome);
  const shape = southShape(seed);
  const tide = tideShape(seed);
  const field = buildZoneHeights(heights, seed, shape, tide);
  const ctx = createSouthCtx({
    canvas,
    north,
    field,
    seed,
    shape,
    spots: [
      ...Object.values(SOUTH_NPC_POINTS),
      ...Object.values(SOUTH_QUEST_POINTS).flat(),
      ...SOUTH_RESPAWN_POINTS.map(({ point }) => point),
      ...SOUTH_SPAWN_CIRCLES.map(({ at }) => at),
      ...SOUTH_SIGNPOSTS.map(({ at }) => at),
      ...TIDE_FIND_PLACES,
    ],
  });

  /** The same canvas with a list of its own: the props of the shoals come after every older one. */
  const shoals: SouthCtx = { ...ctx, props: [] };

  paintBiomes(ctx);
  paintNaturalGround(ctx);
  paintRiver(ctx);
  paintFord(ctx);
  paintFields(ctx);
  paintTown(ctx);
  paintWest(ctx);
  paintEast(ctx);
  paintTide(ctx, tide);
  paintRoads(ctx);
  placeBridge(ctx);
  placeStones(
    ctx,
    SOUTH_WAYSTONES.filter(({ z }) => z < TIDE_Z0),
  );
  placeLandmarks(ctx);
  dressTown(ctx);
  dressRing(ctx);
  dressOutskirts(ctx);
  dressWaters(ctx);
  plantFields(ctx);
  dressMeadows(ctx);
  dressWest(ctx);
  dressEast(ctx);
  placeStones(shoals, TIDE_WAYSTONES);
  dressTide(shoals);
  placeSignposts(ctx);
  blockMasonry(ctx);
  openPorches(ctx);
  applySlopeRule(ctx);
  openPier(ctx);
  const scatter = applyScatter(ctx);
  blockSolids({ ...ctx, props: [...ctx.props, ...shoals.props] }, SPAWN);
  const problems: string[] = [];
  const pocketCells = blockPockets(ctx, problems);
  problems.push(...verify(ctx));
  return {
    ...{ canvas, field, scatter, props: ctx.props, tideProps: shoals.props },
    ...{ pocketCells, problems },
  };
}

// --- the town ---------------------------------------------------------------------------------------

function paintTown(ctx: SouthCtx): void {
  const { canvas, props } = ctx;
  const buildings = [...TOWN_SPECIAL, ...TOWN_HOUSES, ...TOWN_SHEDS, ...OUTSKIRT_BUILDINGS];
  // Meadow and woods end at the walls; the streets, yards and gardens are laid out inside.
  canvas.forRect(rect(436, 1232, 616, 1390), (index, x, z) => {
    if (!insideWalls(x, z)) return;
    canvas.ground[index] = G.grass;
    canvas.blocked[index] = 0;
  });
  for (const { area } of buildings) canvas.paint(expand(area, 0.5), 'dirt', null);
  for (const { area } of TOWN_STREETS) {
    canvas.forRect(area, (index, x, z) => {
      if (!insideWalls(x, z)) return; // corners behind the slanted walls
      canvas.ground[index] = G.cobble;
      canvas.blocked[index] = 0;
    });
  }
  canvas.paint(rect(436, 1390, 616, 1406), 'cobble', 0);
  // Paving up to the plinths of the street fronts, packed dirt behind it: lawn only in the yards.
  canvas.forRect(rect(438, 1234, 614, 1392), (index, x, z) => {
    const ground = canvas.ground[index];
    if ((ground !== G.grass && ground !== G.dirt) || !insideWalls(x, z)) return;
    if (inRect(RAMPART_GARDEN, x, z) || inRect(TEMPLE_GARDEN, x, z)) return;
    let street = Infinity;
    for (const { area } of TOWN_STREETS) street = Math.min(street, distanceToRect(area, x, z));
    if (street < STREET_APRON_M) canvas.ground[index] = G.cobble;
    else if (street < STREET_APRON_M + 1 + 2.5 * valueNoise(southSeed(ctx.seed, 36), x, z, 4)) {
      canvas.ground[index] = G.dirt;
    }
  });
  for (const building of buildings) placeBuilding(ctx, building);
  paintYards(ctx);
  // Trodden ground of the farm yard, its track to the salt road and the yard of the mill.
  canvas.paint(rect(402, 1269, 418, 1278), 'dirt', null);
  canvas.paint(rect(407, 1276, 410.5, 1305), 'dirt', null);
  canvas.forCircle(WINDMILL.x + 4, WINDMILL.z, 7.5, (index) => {
    canvas.ground[index] = G.dirt;
  });

  // Walls (blocked band), then the gates open them again.
  for (const line of TOWN_WALL_LINES) {
    for (let k = 0; k + 1 < line.length; k++) {
      const a = line[k] as Point;
      const b = line[k + 1] as Point;
      canvas.forRect(
        rect(
          Math.min(a.x, b.x) - 2,
          Math.min(a.z, b.z) - 2,
          Math.max(a.x, b.x) + 2,
          Math.max(a.z, b.z) + 2,
        ),
        (index, x, z) => {
          // The battered foot of the wall stands out on the field side.
          const reach = TOWN_WALL_THICKNESS_M / 2 + (insideWalls(x, z) ? 0 : WALL_FOOT_M);
          if (distanceToSegment(x, z, a, b) > reach) return;
          canvas.ground[index] = G.cobble;
          build(ctx, index);
        },
      );
      for (const [from, to] of wallSpans(a, b)) pushWall(ctx, a, b, from, to);
    }
  }
  for (const gate of TOWN_GATES) {
    const [ox, oz] = FRONT_DIR[gate.out];
    const half = gate.opening / 2;
    const { x, z } = gate.at;
    canvas.paint(
      ox === 0
        ? rect(x - half, z - 1.5, x + half, z + 1.5)
        : rect(x - 1.5, z - half, x + 1.5, z + half),
      'cobble',
      0,
    );
    // The drum towers stand beside the opening (radius 2 m, passage ≥ 6 m).
    for (const side of [-1, 1]) {
      canvas.forCircle(
        x + (oz === 0 ? 0 : side * (half + 1)),
        z + (ox === 0 ? 0 : side * (half + 1)),
        2 + TOWER_FOOT_M,
        (index) => build(ctx, index),
      );
    }
    props.push({
      model: 'town_gate',
      x,
      z,
      rotationDeg: facingDeg(ox, oz),
      width: gate.opening,
      depth: 4,
      height: 9,
    });
  }
  for (const tower of TOWN_TOWERS) {
    canvas.forCircle(tower.x, tower.z, TOWN_TOWER_RADIUS_M + TOWER_FOOT_M, (index) =>
      build(ctx, index),
    );
    props.push({
      model: 'round_tower',
      x: tower.x,
      z: tower.z,
      width: 2 * TOWN_TOWER_RADIUS_M,
      depth: 2 * TOWN_TOWER_RADIUS_M,
      height: TOWN_TOWER_HEIGHT_M,
    });
  }

  // Square, stalls, quay.
  disc(canvas, FOUNTAIN.x, FOUNTAIN.z, FOUNTAIN.radius);
  props.push({
    model: 'fountain',
    x: FOUNTAIN.x,
    z: FOUNTAIN.z,
    width: 2 * FOUNTAIN.radius,
    depth: 2 * FOUNTAIN.radius,
    height: 4.5,
  });
  for (const stall of TOWN_STALLS) {
    canvas.paint(stall.area, null, 1);
    const [dx, dz] = FRONT_DIR[stall.front];
    props.push({
      model: 'market_stall',
      x: (stall.area.x0 + stall.area.x1) / 2,
      z: (stall.area.z0 + stall.area.z1) / 2,
      rotationDeg: facingDeg(dx, dz),
      ...buildingSize(stall),
      height: 2.6,
    });
  }
  const edges = [
    438,
    ...PIERS_X.flatMap((x) => [x - PIER_HALF_WIDTH_M, x + PIER_HALF_WIDTH_M]),
    614,
  ];
  for (let k = 0; k + 1 < edges.length; k += 2) {
    const from = edges[k] as number;
    const to = edges[k + 1] as number;
    const count = Math.ceil((to - from) / 12);
    for (let i = 0; i < count; i++) {
      props.push({
        model: 'quay_wall',
        x: round2(from + ((i + 0.5) * (to - from)) / count),
        z: QUAY_EDGE_Z + 1.25,
        width: round2((to - from) / count),
        depth: 1.5,
        height: 3.5,
      });
    }
  }
  for (const x of PIERS_X) {
    // A stone footing of one metre around the planks, blocked: the client lets the outermost metre of
    // the land slope into the water, and nobody may stand there.
    canvas.paint(
      rect(x - PIER_HALF_WIDTH_M - 1, QUAY_EDGE_Z, x + PIER_HALF_WIDTH_M + 1, PIER_END_Z + 1),
      'cobble',
      1,
    );
    // A stone ramp down from the quay, then planks on the level part.
    const deck = QUAY_EDGE_Z + PIER_RAMP_M;
    const half = PIER_HALF_WIDTH_M;
    canvas.paint(rect(x - half, QUAY_EDGE_Z, x + half, deck), 'cobble', 0);
    canvas.paint(rect(x - half, deck, x + half, PIER_END_Z), 'boardwalk', 0);
    props.push({
      model: 'dock',
      style: 'timber',
      x,
      z: (deck + PIER_END_Z) / 2,
      width: 2 * PIER_HALF_WIDTH_M,
      depth: PIER_END_Z - deck,
      height: PIER_PLANKS_M,
    });
    pierWalls(x, deck, props);
  }
  for (const boat of BOATS) {
    const [dx, dz] = FRONT_DIR[boat.bow];
    props.push({
      model: 'boat',
      style: boat.style,
      x: boat.at.x,
      z: boat.at.z,
      rotationDeg: round2(facingDeg(dx, dz) + (boat.turn ?? 0)),
      ...(boat.style === 'boat_sail'
        ? { width: 4, depth: 13, height: 12 }
        : { width: 2, depth: 5.5, height: 1.4 }),
    });
  }
}

/** Masonry around a pier on its blocked footing: down the ramp, along the planks, across the end. */
function pierWalls(x: number, deck: number, props: PropSpec[]): void {
  const offset = PIER_HALF_WIDTH_M + PIER_WALL_M / 2;
  // Masonry beside the ramp, a timber edge on pilings beside the planks.
  const wall = (at: Point, width: number, dx: number, dz: number, timber = true) =>
    props.push({
      model: 'quay_wall',
      ...(timber ? { style: 'timber' as const } : {}),
      x: round2(at.x),
      z: round2(at.z),
      rotationDeg: facingDeg(dx, dz),
      width: round2(width),
      depth: PIER_WALL_M,
      height: 3.5,
    });
  // The quay wall itself is 1.5 m deep and starts half a metre behind the quay edge.
  const cuts = [QUAY_EDGE_Z + 2, deck];
  const pieces = Math.ceil((PIER_END_Z - deck) / 12);
  for (let i = 1; i <= pieces; i++) cuts.push(deck + ((PIER_END_Z - deck) * i) / pieces);
  for (const side of [-1, 1]) {
    for (let i = 0; i + 1 < cuts.length; i++) {
      const [z0, z1] = [cuts[i] as number, cuts[i + 1] as number];
      wall({ x: x + side * offset, z: (z0 + z1) / 2 }, z1 - z0, side, 0, z0 >= deck);
    }
  }
  wall({ x, z: PIER_END_Z + PIER_WALL_M / 2 }, 2 * (PIER_HALF_WIDTH_M + PIER_WALL_M), 0, 1);
}

/** Wall pieces of at most 12 m between the gates of the segment (arc lengths from `a`). */
function wallSpans(a: Point, b: Point): [number, number][] {
  const length = Math.hypot(b.x - a.x, b.z - a.z);
  const cuts = TOWN_GATES.filter((gate) => distanceToSegment(gate.at.x, gate.at.z, a, b) < 0.5)
    .map((gate) => {
      const s = Math.hypot(gate.at.x - a.x, gate.at.z - a.z);
      return [s - gate.opening / 2, s + gate.opening / 2] as const;
    })
    .sort((p, q) => p[0] - q[0]);
  const spans: [number, number][] = [];
  let from = 0;
  for (const [s0, s1] of [...cuts, [length, length] as const]) {
    const count = Math.ceil((s0 - from) / 12);
    for (let i = 0; i < count; i++) {
      spans.push([from + ((s0 - from) * i) / count, from + ((s0 - from) * (i + 1)) / count]);
    }
    from = s1;
  }
  return spans;
}

function pushWall(ctx: SouthCtx, a: Point, b: Point, from: number, to: number): void {
  const length = Math.hypot(b.x - a.x, b.z - a.z);
  const mid = (from + to) / 2 / length;
  const x = a.x + (b.x - a.x) * mid;
  const z = a.z + (b.z - a.z) * mid;
  let nx = -(b.z - a.z) / length;
  let nz = (b.x - a.x) / length;
  if (nx * (x - TOWN_CENTRE.x) + nz * (z - TOWN_CENTRE.z) < 0) {
    nx = -nx;
    nz = -nz;
  }
  ctx.props.push({
    model: 'town_wall',
    x: round2(x),
    z: round2(z),
    rotationDeg: facingDeg(nx, nz),
    width: round2(to - from),
    depth: TOWN_WALL_THICKNESS_M,
    height: TOWN_WALL_HEIGHT_M,
  });
}

// --- landmarks, stones, signs ------------------------------------------------------------------------

function placeLandmarks(ctx: SouthCtx): void {
  const { canvas, props } = ctx;
  disc(canvas, LIGHTHOUSE.x, LIGHTHOUSE.z, LIGHTHOUSE.radius + TOWER_FOOT_M);
  props.push({
    model: 'lighthouse',
    x: LIGHTHOUSE.x,
    z: LIGHTHOUSE.z,
    rotationDeg: facingDeg(706 - LIGHTHOUSE.x, 1416 - LIGHTHOUSE.z),
    width: 2 * LIGHTHOUSE.radius,
    depth: 2 * LIGHTHOUSE.radius,
    height: LIGHTHOUSE.height,
  });
  disc(canvas, WINDMILL.x, WINDMILL.z, WINDMILL.radius);
  props.push({
    model: 'windmill',
    x: WINDMILL.x,
    z: WINDMILL.z,
    rotationDeg: facingDeg(1, 0),
    width: 2 * WINDMILL.radius,
    depth: 2 * WINDMILL.radius,
    height: WINDMILL.height,
  });
  props.push({
    model: 'waterfall',
    x: SILVER_FALLS.x,
    z: SILVER_FALLS.z,
    rotationDeg: facingDeg(0, 1),
    width: SILVER_FALLS.width,
    height: SILVER_FALLS.height,
  });
}

function placeStones(ctx: SouthCtx, stones: readonly { id: string; x: number; z: number }[]): void {
  const { canvas, props } = ctx;
  for (const stone of stones) {
    canvas.forCircle(stone.x, stone.z, 4.5, (index) => {
      canvas.ground[index] = G.cobble;
      canvas.blocked[index] = 0;
    });
    disc(canvas, stone.x, stone.z, WAYSTONE_BLOCK_RADIUS_M);
    // The stepped base belongs to the town; the stones of the open land stand like those in the north.
    if (stone.id === 'kotvin')
      props.push({ model: 'waystone', style: 'stone_base', x: stone.x, z: stone.z });
    else props.push({ model: 'waystone', x: stone.x, z: stone.z });
  }
}

function placeSignposts(ctx: SouthCtx): void {
  for (const post of SOUTH_SIGNPOSTS) {
    for (const board of post.boards) {
      ctx.props.push({
        model: 'signpost',
        x: post.at.x,
        z: post.at.z,
        rotationDeg: round2(signRotationDeg(post.at, board.toward)),
        labelKey: board.labelKey,
      });
    }
  }
}

// --- slope rule, scatter, pockets ----------------------------------------------------------------------

/**
 * Stage 2 (walkability audit): on open land of the coast blocked ⇔ rock, cell by cell. A cell closes and
 * turns to rock where the drawn ground really is steep (`WALK_SLOPE` with a ragged edge, or a quad over
 * `MAX_WALKABLE_SLOPE`); every gentler bank stays green and open, down to the water. Whole quads over the
 * old limit close only on paving. Land that is closed anyway
 * (mountains) shows rock from `ROCK_SLOPE` on, like the north (./world `applySlopeRule`).
 */
function applySlopeRule(ctx: SouthCtx): void {
  const { canvas, field, seed } = ctx;
  const cells = HEIGHT_SPACING_M / MAP_CELL_SIZE_M;
  const natural = new Set<number>([
    G.grass,
    G.forest,
    G.field,
    G.mud,
    G.sand,
    G.heath,
    G.ash,
    G.rock,
    G.salt,
    G.dirt,
    G.tideflat,
    G.gully,
  ]);
  const fray = [32, 33, 34, 35].map((k) => southSeed(seed, k)) as [number, number, number, number];
  for (let j = SOUTH_Z0 / HEIGHT_SPACING_M; j + 1 < field.rows; j++) {
    for (let i = 0; i + 1 < field.cols; i++) {
      const steepest = sampleSlope(field, i, j);
      if (steepest <= OPEN_QUAD_SLOPE + 1e-6) continue;
      for (let r = j * cells; r < (j + 1) * cells; r++) {
        for (let c = i * cells; c < (i + 1) * cells; c++) {
          const index = r * COLS + c;
          const ground = canvas.ground[index] as number;
          // Flat stones lead over the bed of a ford.
          if (ground === G.ford) continue;
          if (ctx.built[index] || !natural.has(ground)) {
            canvas.blocked[index] = 1;
            continue;
          }
          const x = cellCentre(c);
          const z = cellCentre(r);
          const slope = slopeAt(field, x, z) + rockFray(fray, x, z, 0.12);
          if (canvas.blocked[index]) {
            if (slope > ROCK_SLOPE) canvas.ground[index] = G.rock;
          } else if (slope > WALK_SLOPE || steepest > MAX_WALKABLE_SLOPE) {
            canvas.blocked[index] = 1;
            canvas.ground[index] = G.rock;
          }
        }
      }
    }
  }
}

/** The shared scatter on the rows of the coast; footprints are clipped at the frozen north. */
function applyScatter(ctx: SouthCtx): ScatterInstance[] {
  const { canvas, north } = ctx;
  const lookup = scatterLookup(canvas);
  const all: ScatterInstance[] = [];
  for (let cz = SOUTH_Z0 / SCATTER_CELL_M; cz < ZONE_DEPTH_M / SCATTER_CELL_M; cz++) {
    for (let cx = 0; cx < ZONE_WIDTH_M / SCATTER_CELL_M; cx++) {
      for (const tree of scatterCell(SCATTER_SEED, cx, cz, lookup)) {
        all.push(tree);
        for (const index of scatterFootprint(canvas, tree)) {
          if (index >= north.blocked.length) canvas.blocked[index] = 1;
        }
      }
    }
  }
  return all;
}

/**
 * Blocks walkable cells nobody can reach; a pocket of more than 1 m² inside the walls is a mistake. A pocket that begins in the
 * old land and goes on over z 1024 was left open there (./world `blockPockets`): it closes in both canvases.
 */
function blockPockets(ctx: SouthCtx, problems: string[]): number {
  const { canvas, north } = ctx;
  const seam = north.blocked.length - COLS;
  const close = (index: number) => {
    canvas.blocked[index] = 1;
    if (index < north.blocked.length) north.blocked[index] = 1;
  };
  const reached = new Uint8Array(canvas.blocked.length);
  for (const { x, z } of FLOOD_STARTS) floodFrom(canvas, canvas.indexAt(x, z), reached);
  let count = 0;
  for (let start = seam; start < canvas.blocked.length; start++) {
    if (canvas.blocked[start] || reached[start]) continue;
    const pocket = [start];
    close(start);
    for (let k = 0; k < pocket.length; k++) {
      const index = pocket[k] as number;
      const col = index % COLS;
      for (const next of [
        col > 0 ? index - 1 : -1,
        col < COLS - 1 ? index + 1 : -1,
        index - COLS,
        index + COLS,
      ]) {
        if (next < 0 || next >= canvas.blocked.length || canvas.blocked[next]) continue;
        close(next);
        pocket.push(next);
      }
    }
    count += pocket.length;
    const x = cellCentre(start % COLS);
    const z = cellCentre(Math.floor(start / COLS));
    if (pocket.length > MAX_TOWN_POCKET_CELLS && x > 437 && x < 615 && z > 1233 && z < 1404) {
      problems.push(`pocket of ${pocket.length} cells inside the walls at (${x}, ${z})`);
    }
  }
  return count;
}

function verify(ctx: SouthCtx): string[] {
  const { canvas, north } = ctx;
  const reached = floodFrom(canvas, canvas.indexAt(SPAWN.x, SPAWN.z));
  const problems: string[] = [];
  const open = (label: string, { x, z }: Point) => {
    const index = canvas.indexAt(x, z);
    if (index < 0 || reached[index] !== 1) problems.push(`${label} (${x}, ${z}) is not reachable`);
  };
  for (const road of SOUTH_ROADS) {
    const length = polylineLength(road.points);
    for (let s = 0; s <= length; s += 1) {
      const p = pointAt(road.points, s);
      const index = canvas.indexAt(p.x, p.z);
      if (index >= 0 && reached[index] === 1) continue;
      problems.push(`road ${road.id}: (${p.x.toFixed(1)}, ${p.z.toFixed(1)}) is not reachable`);
      break;
    }
  }
  for (const point of SOUTH_RESPAWN_POINTS) open(`respawn point ${point.id}`, point.point);
  for (const [id, point] of Object.entries(SOUTH_NPC_POINTS)) open(`npc point ${id}`, point);
  for (const [id, points] of Object.entries(SOUTH_QUEST_POINTS)) {
    for (const point of points) open(`quest point ${id}`, point);
  }
  for (const x of PIERS_X) open('pier end', { x, z: PIER_END_Z - 1 });
  for (const { mob, at, radius } of SOUTH_SPAWN_CIRCLES) {
    open(`spawn circle ${mob}`, at);
    let cells = 0;
    let walk = 0;
    canvas.forCircle(at.x, at.z, radius, (index) => {
      cells++;
      if (reached[index]) walk++;
    });
    if (walk / cells < 0.7) {
      problems.push(
        `spawn circle ${mob} (${at.x}, ${at.z}): only ${((100 * walk) / cells).toFixed(0)} % reachable`,
      );
    }
  }
  for (const { name, area } of SOUTH_MOB_AREAS) {
    let cells = 0;
    let walk = 0;
    canvas.forRect(area, (index) => {
      cells++;
      if (reached[index]) walk++;
    });
    if (walk / cells < 0.6) {
      problems.push(`mob area ${name}: only ${((100 * walk) / cells).toFixed(0)} % reachable`);
    }
  }
  problems.push(...verifyTide(canvas, reached));
  // The old land is finished before the coast begins (M6.4): not one cell of it changes here.
  for (let index = 0; index < north.blocked.length; index++) {
    if (
      canvas.blocked[index] === north.blocked[index] &&
      canvas.ground[index] === north.ground[index] &&
      canvas.biome[index] === north.biome[index]
    )
      continue;
    const x = cellCentre(index % COLS);
    const z = cellCentre(Math.floor(index / COLS));
    problems.push(`cell (${x}, ${z}) of the old land changed`);
    break;
  }
  return problems;
}
