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

/**
 * Size of the M4–M5.1 valley window (the whole zone before M6.2). M6.2 grew the zone to
 * WORLD_SIZE_M (./world-layout.ts); the window keeps its constants and stays byte-identical.
 */
export const VALLEY_SIZE_M = 256;
/** Outermost ring of the valley window blocked for movement (opened at the M6.2 passes). */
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
/** Walkable crossing of the stream on the gate -> forest-hollow road (ground `bridge`). */
export const BRIDGE = rect(116, 133, 129, 139);
/**
 * M4.2 (docs/milestones/M4.2.md §5): shallow ford north of the bridge on the direct path from the
 * gate to the forest hollow. Painted after the water as ground `ford`, walkable (normal speed).
 * The stream centre is x ≈ 114 here (water 112-116), so the rect covers it with 1 m of bank.
 */
export const FORD = rect(111, 92, 117, 98);

// --- paths (dirt, 3 m wide, kept free of obstacles 2 m around) --------------------------------------
export const PATH_HALF_WIDTH_M = 1.5;
export const PATH_CLEARANCE_M = 2;
export const CROSSROADS: Point = { x: 150, z: 136 };
export const PATHS: readonly (readonly Point[])[] = [
  [{ x: 96, z: 136 }, CROSSROADS], // gate -> bridge -> crossroads
  [CROSSROADS, { x: 160, z: 100 }, { x: 190, z: 60 }], // north branch into the forest clearing
  [CROSSROADS, { x: 165, z: 180 }, { x: 195, z: 210 }], // south branch onto the rocky slope
  // M4.2: gate -> past the beginner meadow -> ford -> forest edge -> west side of hollow_meadow.
  [
    { x: 100, z: 136 },
    { x: 104, z: 112 },
    { x: 106, z: 95 },
    { x: 120, z: 95 },
    { x: 142, z: 86 },
    { x: 166, z: 72 },
  ],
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
  // M4.2 beginner area north of the town, west of the stream (docs/milestones/M4.2.md §5).
  { name: 'honey_meadow', area: rectSize(64, 62, 38, 28) },
  { name: 'hollow_meadow', area: rectSize(165, 40, 50, 45) },
  { name: 'hollow_edge', area: rectSize(140, 15, 25, 45) },
  { name: 'rocky_slope', area: rectSize(170, 175, 65, 60) },
];

/**
 * M4.3 (docs/milestones/M4.3.md §8.1): a ruined watchtower on the rocky slope, west of the
 * `rocky_slope` mob area (the mini-boss lives south of the tower) and well away from the south path.
 * Prop `ruin_tower` 6 x 6 x 7 m; its round footprint (RUIN_TOWER_BLOCK_RADIUS_M) is blocked.
 */
export const RUIN_TOWER: Point & { width: number; depth: number; height: number } = {
  x: 156,
  z: 206,
  width: 6,
  depth: 6,
  height: 7,
};
export const RUIN_TOWER_BLOCK_RADIUS_M = 2.6;

/** Name of the M4.2 beginner mob area (passive level-1 mobs, content/zones/greenhollow.yaml). */
export const BEGINNER_AREA_NAME = 'honey_meadow';
/** Centre of `honey_meadow` (the E2E `play` scenario walks there). */
export const HONEY_MEADOW_CENTRE: Point = { x: 83, z: 76 };
/**
 * Fixed bushes in the beginner meadow (visual only, no collision): the meadow is reserved from
 * the random scatter so it stays clean grass, these few make it look less bare.
 */
export const HONEY_MEADOW_BUSHES: readonly Point[] = [
  { x: 67, z: 65 },
  { x: 98.5, z: 66 },
  { x: 72, z: 86.5 },
  { x: 95, z: 84 },
  { x: 81, z: 64.5 },
];

/** Points that must stay walkable (E2E, zone YAML): spawn, E2E targets, NPC, mob spawn centre. */
export const KEEP_FREE_POINTS: readonly Point[] = [
  PLAYER_SPAWN,
  { x: 64, z: 140 },
  { x: 104, z: 136 },
  { x: 52, z: 128 }, // where Vesna stood until M6.5: stays free, so the valley stays byte-identical
  { x: 190, z: 62 }, // mob spawn centre (zone YAML spawns[0])
  // M4.2: beginner meadow centre, the ford approach (west bank, middle, east bank).
  HONEY_MEADOW_CENTRE,
  { x: 106, z: 95 },
  { x: 114, z: 95 },
  { x: 120, z: 95 },
];

/** One board of a signpost: i18n key of the label and the point it points at. */
export interface SignBoard {
  labelKey: string;
  toward: Point;
}
/** A signpost: one pole at `at` with boards stacked top-down in the listed order. */
export interface Signpost {
  name: string;
  at: Point;
  boards: readonly SignBoard[];
}
/** Scatter keeps this radius around every signpost pole free (the post has no collision). */
export const SIGNPOST_RESERVE_M = 1.5;

/** M4.2 signposts S1-S4 (docs/milestones/M4.2.md §5); one `signpost` prop per board. */
export const SIGNPOSTS: readonly Signpost[] = [
  {
    name: 'S1 gate fork',
    at: { x: 103.5, z: 131.5 },
    boards: [
      { labelKey: 'sign.to_honey_meadow', toward: { x: 104, z: 112 } },
      { labelKey: 'sign.to_hollow_ford', toward: { x: 104, z: 112 } },
      { labelKey: 'sign.to_hollow', toward: { x: 122.5, z: 136 } },
      { labelKey: 'sign.to_rocky_slope', toward: { x: 122.5, z: 136 } },
      { labelKey: 'sign.to_town', toward: { x: 96, z: 136 } },
    ],
  },
  {
    name: 'S2 meadow corner',
    at: { x: 101.5, z: 97 },
    boards: [
      { labelKey: 'sign.to_honey_meadow', toward: HONEY_MEADOW_CENTRE },
      { labelKey: 'sign.to_hollow_ford', toward: { x: 120, z: 95 } },
      { labelKey: 'sign.to_town', toward: { x: 100, z: 136 } },
    ],
  },
  {
    name: 'S3 ford east bank',
    at: { x: 123, z: 99 },
    boards: [
      { labelKey: 'sign.to_hollow', toward: { x: 142, z: 86 } },
      { labelKey: 'sign.to_honey_meadow', toward: { x: 106, z: 95 } },
      { labelKey: 'sign.to_town', toward: { x: 106, z: 95 } },
    ],
  },
  {
    name: 'S4 crossroads',
    at: { x: 146.5, z: 131.5 },
    boards: [
      { labelKey: 'sign.to_hollow', toward: { x: 160, z: 100 } },
      { labelKey: 'sign.to_rocky_slope', toward: { x: 165, z: 180 } },
      { labelKey: 'sign.to_town', toward: { x: 122.5, z: 136 } },
    ],
  },
];

/**
 * Heading of a board in the prop convention (`rot`, direction (sin rot, cos rot) in x/z) and the
 * Tiled `rotation_deg` the generator writes for it (the importer turns it back into
 * `rot = -deg * PI / 180`).
 */
export function signRotationDeg(from: Point, toward: Point): number {
  return (-Math.atan2(toward.x - from.x, toward.z - from.z) * 180) / Math.PI;
}

/** Straight segments the E2E walks; every cell they touch must stay walkable. */
export const KEEP_FREE_SEGMENTS: readonly (readonly [Point, Point])[] = [
  [PLAYER_SPAWN, { x: 104, z: 136 }],
  [
    { x: 36.25, z: 116.25 },
    { x: 104, z: 136 },
  ],
];
