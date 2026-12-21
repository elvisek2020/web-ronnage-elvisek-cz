/**
 * Fixed layout of `zone.greenhollow` ("Zelená úžlabina"), docs/milestones/M2.md §4.4. The
 * generator, the E2E test (tools/e2e m2) and content/zones/greenhollow.yaml rely on these
 * coordinates: change them only together. Metres; x grows east, z grows south. A `Rect` covers
 * x in [x0, x1), z in [z0, z1); a cell belongs to a rect when its centre does.
 */

export interface Rect {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}
export interface Point {
  x: number;
  z: number;
}

export const rect = (x0: number, z0: number, x1: number, z1: number): Rect => ({ x0, z0, x1, z1 });
/** Rect from the minimum corner and size. */
export const rectSize = (x: number, z: number, width: number, depth: number): Rect =>
  rect(x, z, x + width, z + depth);

export const ZONE_SIZE_M = 256;
/** Outermost ring blocked for movement. */
export const BORDER_M = 1;

// --- town ---------------------------------------------------------------------------------------
/** Outer edge of the town wall ring (walls are 1 m thick, inside this rect). */
export const TOWN = rect(24, 100, 96, 172);
export const WALL_THICKNESS_M = 1;
/** Opening in the east wall (z range), walkable cobble. */
export const GATE_Z0 = 132;
export const GATE_Z1 = 140;
export const GATE_PROP: Point & { width: number } = { x: 95.5, z: 136, width: 8 };
export const MARKET_SQUARE = rect(44, 120, 76, 152);
export const TOWN_ROAD = rect(76, 133, 96, 139);
export const PLAYER_SPAWN: Point = { x: 60, z: 140 };
export const WELL: Point & { radius: number } = { x: 60, z: 132, radius: 1.25 };

/** Blocked house footprints H1-H6 (a `house` prop sits at each centre with the footprint size). */
export const HOUSES: readonly Rect[] = [
  rect(30, 106, 42, 116), // H1
  rect(48, 106, 58, 114), // H2
  rect(64, 106, 74, 114), // H3
  rect(80, 106, 90, 118), // H4
  rect(30, 150, 40, 162), // H5
  rect(78, 154, 90, 166), // H6
];

/**
 * Market stalls (blocked footprint 3 x 2 m): more than 4 m from the spawn point, off the lines
 * spawn -> gate and H1 -> (104, 136), away from the herbalist NPC (52, 128) and the well.
 */
export const STALLS: readonly Rect[] = [
  rectSize(46.5, 145, 3, 2), // centre (48, 146)
  rectSize(54.5, 147, 3, 2), // centre (56, 148)
  rectSize(68.5, 146, 3, 2), // centre (70, 147)
];

// --- stream and bridge -----------------------------------------------------------------------------
/** Centre line of the stream: water where |x - streamCentreX(z)| < STREAM_HALF_WIDTH_M. */
export const streamCentreX = (z: number): number => 120 + 6 * Math.sin((2 * Math.PI * z) / 128);
export const STREAM_HALF_WIDTH_M = 2;
/** The only walkable crossing of the stream (ground `bridge`). */
export const BRIDGE = rect(116, 133, 129, 139);

// --- paths (dirt, 3 m wide, kept free of obstacles 2 m around) --------------------------------------
export const PATH_HALF_WIDTH_M = 1.5;
export const PATH_CLEARANCE_M = 2;
export const CROSSROADS: Point = { x: 150, z: 136 };
export const PATHS: readonly (readonly Point[])[] = [
  [{ x: 96, z: 136 }, CROSSROADS], // gate -> bridge -> crossroads
  [CROSSROADS, { x: 160, z: 100 }, { x: 190, z: 60 }], // north branch into the forest clearing
  [CROSSROADS, { x: 165, z: 180 }, { x: 195, z: 210 }], // south branch onto the rocky slope
];

// --- natural regions -------------------------------------------------------------------------------
/** Forest hollow (NE): pines/oaks, forest ground; the clearing has no trees. */
export const FOREST = rect(136, 8, 250, 110);
export const CLEARING = rect(165, 40, 215, 85);
/** Rocky slope (SE): rock ground patches, outcrops and boulders. */
export const ROCKY_SLOPE = rect(136, 150, 250, 248);
/** West meadow (outside the town): scattered trees and rocks, a pasture fence. */
export const WEST_MEADOW = rect(4, 4, 115, 252);
/** Middle band east of the stream between forest and rocky slope (light scatter). */
export const EAST_FIELDS = rect(130, 110, 250, 150);
/** Pasture enclosed by a fence (blocked line) with an opening on the east side. */
export const PASTURE = rect(6, 30, 18, 60);
export const PASTURE_OPENING_Z0 = 42;
export const PASTURE_OPENING_Z1 = 45;

// --- object layers -----------------------------------------------------------------------------------
export const MOB_AREAS: readonly { name: string; area: Rect }[] = [
  { name: 'hollow_meadow', area: rectSize(165, 40, 50, 45) },
  { name: 'hollow_edge', area: rectSize(140, 15, 25, 45) },
  { name: 'rocky_slope', area: rectSize(170, 175, 65, 60) },
];

/** Points that must stay walkable (E2E, zone YAML): spawn, E2E targets, NPC, mob spawn centre. */
export const KEEP_FREE_POINTS: readonly Point[] = [
  PLAYER_SPAWN,
  { x: 64, z: 140 },
  { x: 104, z: 136 },
  { x: 52, z: 128 }, // NPC npc.herbalist_vesna
  { x: 190, z: 62 }, // mob spawn centre (zone YAML spawns[0])
];

/** Straight segments the E2E walks; every cell they touch must stay walkable. */
export const KEEP_FREE_SEGMENTS: readonly (readonly [Point, Point])[] = [
  [PLAYER_SPAWN, { x: 104, z: 136 }],
  [
    { x: 36.25, z: 116.25 },
    { x: 104, z: 136 },
  ],
];
