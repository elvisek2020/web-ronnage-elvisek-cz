/**
 * M6.3 layout of the southern coast of `zone.greenhollow` (docs/milestones/M6.3.md §2, §4, ADR 0052):
 * the zone grows south from 1024 × 1024 m to 1024 × 1536 m. `ROWS`, `WORLD_SIZE_M` and
 * `HEIGHT_SAMPLES` of the old generator keep their values and mean the frozen north block; the
 * constants here describe the whole zone and the new strip z ≥ 1024. Kotvín itself: ./south-town.
 *
 * Owner: W1 (first form by the coordinator). Only release R1 (slice C, x 330–740) has data here.
 */
import { MAP_CELL_SIZE_M } from '@ronnage/content-schema';
import { rect, type Point, type Rect } from './layout';
import { WORLD_SIZE_M, type WorldSignpost } from './world-layout';

/** Whole zone (metres), its nav rows and height sample rows (columns are those of the north). */
export const ZONE_WIDTH_M = WORLD_SIZE_M;
export const ZONE_DEPTH_M = 1536;
export const ZONE_ROWS = ZONE_DEPTH_M / MAP_CELL_SIZE_M;
export const ZONE_HEIGHT_ROWS = ZONE_DEPTH_M / 4 + 1;
/** The new strip starts here (= the old southern edge). */
export const SOUTH_Z0 = WORLD_SIZE_M;

/**
 * Slices of the coast: C = Kotvín (R1), W = Slaniska, E = Vraní útesy (both R2). A slice that is off
 * is a mountain. The only trace of R2 in the generator.
 */
export type SouthSlice = 'C' | 'W' | 'E';
export const SOUTH_SLICES: readonly SouthSlice[] = ['C'];
/** Walkable land of slice C never leaves these x bounds while its neighbours are closed (§11). */
export const SLICE_C_MIN_X = 326;
export const SLICE_C_MAX_X = 748;

/** The landslide (`rubble`) that ends the salt road in R1 comes down the western slope here. */
export const LANDSLIDE_Z = 1292;

/** Steepest quad (rise per metre) of the old rule: land gentler than this is always open. */
export const OPEN_QUAD_SLOPE = 0.15;
/** Width (m) of the rock scarp behind the edge of the walkable land (./south-heights). */
export const SCARP_WIDTH_M = 5;
/** Changes north of z 1024 are allowed only this close to the centre line of an open pass (§4.1). */
export const PASS_CORRIDOR_M = 28;
/** Heights of the north may change (only be lowered) from here to the south. */
export const PASS_HEIGHT_Z0 = 972;

export interface SouthRoad {
  id: string;
  points: readonly Point[];
}

/** Centre lines of the R1 roads (dirt 4.5 m, `sand` verge 1.5 m), north to south. */
export const SOUTH_ROADS: readonly SouthRoad[] = [
  {
    // Kupecká soutěska: junction with the Mohyly road -> pass -> Horní brána. The pass road.
    id: 'harbor_road',
    points: [
      { x: 466, z: 766 },
      { x: 480, z: 800 },
      { x: 486, z: 850 },
      { x: 486, z: 920 },
      { x: 494, z: 980 },
      { x: 500, z: 1024 },
      { x: 500, z: 1070 },
      { x: 512, z: 1120 },
      { x: 524, z: 1170 },
      { x: 520, z: 1205 },
      { x: 520, z: 1232 },
    ],
  },
  {
    // Solná brána -> landslide (`rubble`, R1 ends here).
    id: 'salt_road',
    points: [
      { x: 436, z: 1308 },
      { x: 400, z: 1306 },
      { x: 352, z: 1292 },
    ],
  },
  {
    // Říční brána -> bridge -> Zářečí.
    id: 'cliff_road',
    points: [
      { x: 616, z: 1308 },
      { x: 664, z: 1308 },
      { x: 700, z: 1300 },
    ],
  },
  {
    id: 'beacon_path',
    points: [
      { x: 700, z: 1300 },
      { x: 706, z: 1340 },
      { x: 702, z: 1385 },
      { x: 706, z: 1416 },
    ],
  },
  {
    id: 'mill_lane',
    points: [
      { x: 524, z: 1170 },
      { x: 470, z: 1180 },
      { x: 420, z: 1192 },
    ],
  },
];

/** The road whose corridor cuts the old rim (index into `SOUTH_ROADS`). */
export const PASS_ROAD: SouthRoad = SOUTH_ROADS[0] as SouthRoad;

/** River Stříbrnice from the falls under the ridge into the bay (half width grows downstream). */
export const RIVER_STRIBRNICE = {
  points: [
    { x: 640, z: 1062 },
    { x: 638, z: 1076 },
    { x: 645, z: 1088 },
    { x: 640, z: 1102 },
    { x: 649, z: 1126 },
    { x: 640, z: 1165 },
    { x: 652, z: 1210 },
    { x: 642, z: 1255 },
    { x: 638, z: 1308 },
    { x: 638, z: 1360 },
    { x: 640, z: 1404 },
    { x: 646, z: 1436 },
  ] as readonly Point[],
  halfWidthM: [3, 6] as const,
};

/** Coast line, x ascending: land to the north, the sea to the south. */
export const COAST: readonly Point[] = [
  { x: 150, z: 1536 },
  { x: 158, z: 1500 },
  { x: 190, z: 1476 },
  { x: 240, z: 1452 },
  { x: 300, z: 1440 },
  { x: 360, z: 1430 },
  { x: 410, z: 1418 },
  { x: 436, z: 1406 },
  { x: 616, z: 1406 },
  { x: 631, z: 1411 },
  { x: 640, z: 1424 },
  { x: 668, z: 1430 },
  { x: 700, z: 1440 },
  { x: 728, z: 1462 },
  { x: 744, z: 1492 },
  { x: 752, z: 1536 },
];
/** Sea surface (m): the client reads it from the water of the edge cells (§4.2.3). */
export const SEA_LEVEL_M = -1;

/** z of the coast line at x (∞ west and east of the bay: no sea there). */
export function coastZ(x: number): number {
  for (let i = 0; i + 1 < COAST.length; i++) {
    const a = COAST[i] as Point;
    const b = COAST[i + 1] as Point;
    if (x < a.x || x > b.x) continue;
    return a.z + ((b.z - a.z) * (x - a.x)) / (b.x - a.x);
  }
  return Infinity;
}

/** Grain fields and vegetable plots (`field` ground), corners clockwise: never an axis-aligned grid. */
export interface SouthField {
  id: string;
  points: readonly Point[];
  /** Edges (index of their first corner) with a row of trees and bushes. */
  hedgerows: readonly number[];
  /** Edges with a fence (a gap of 5 m in the middle lets everybody through). */
  fences: readonly number[];
  /** Hay stacks, most of them on the stubble. */
  stacks: number;
  /** A harvest wagon stands on the stubble. */
  wagon?: boolean;
}
export const FIELDS: readonly SouthField[] = [
  {
    // The strip a traveller sees first, left of the harbour road (the pasture lies in front of it).
    id: 'pass_east',
    points: [
      { x: 533, z: 1149 },
      { x: 573, z: 1142 },
      { x: 579, z: 1166 },
      { x: 536, z: 1173 },
    ],
    hedgerows: [1],
    fences: [],
    stacks: 3,
    wagon: true,
  },
  {
    // Right behind Horní brána, east of the harbour road.
    id: 'gate_east',
    points: [
      { x: 533, z: 1187 },
      { x: 586, z: 1180 },
      { x: 594, z: 1219 },
      { x: 531, z: 1222 },
    ],
    hedgerows: [0, 1],
    fences: [3],
    stacks: 5,
    wagon: true,
  },
  {
    id: 'gate_west',
    points: [
      { x: 447, z: 1196 },
      { x: 507, z: 1188 },
      { x: 510, z: 1220 },
      { x: 466, z: 1223 },
    ],
    hedgerows: [0, 3],
    fences: [1],
    stacks: 5,
    wagon: true,
  },
  {
    id: 'mill_north',
    points: [
      { x: 436, z: 1144 },
      { x: 499, z: 1127 },
      { x: 510, z: 1163 },
      { x: 443, z: 1175 },
    ],
    hedgerows: [0, 3],
    fences: [1, 2],
    stacks: 6,
    wagon: true,
  },
  {
    id: 'mill_west',
    points: [
      { x: 349, z: 1178 },
      { x: 389, z: 1168 },
      { x: 394, z: 1212 },
      { x: 355, z: 1222 },
    ],
    hedgerows: [0, 1],
    fences: [2],
    stacks: 4,
  },
  {
    id: 'farm_west',
    points: [
      { x: 352, z: 1243 },
      { x: 387, z: 1252 },
      { x: 384, z: 1291 },
      { x: 356, z: 1279 },
    ],
    hedgerows: [0, 3],
    fences: [1],
    stacks: 4,
  },
  {
    id: 'salt_gate',
    points: [
      { x: 391, z: 1316 },
      { x: 427, z: 1319 },
      { x: 428, z: 1341 },
      { x: 394, z: 1338 },
    ],
    hedgerows: [2],
    fences: [0],
    stacks: 3,
  },
  {
    id: 'suburb_north',
    points: [
      { x: 668, z: 1234 },
      { x: 700, z: 1228 },
      { x: 704, z: 1263 },
      { x: 671, z: 1271 },
    ],
    hedgerows: [0, 3],
    fences: [2],
    stacks: 4,
    wagon: true,
  },
];

/** Fenced pastures: corners clockwise, hay stacks and single oaks at fixed points. */
export const PASTURES: readonly {
  id: string;
  points: readonly Point[];
  stacks: readonly Point[];
  oaks: readonly Point[];
  trough: Point;
}[] = [
  {
    id: 'pass_pasture',
    points: [
      { x: 530, z: 1104 },
      { x: 566, z: 1097 },
      { x: 572, z: 1134 },
      { x: 532, z: 1141 },
    ],
    stacks: [
      { x: 541, z: 1112 },
      { x: 546, z: 1107.5 },
      { x: 562, z: 1127 },
      { x: 538, z: 1133 },
    ],
    oaks: [
      { x: 555, z: 1116 },
      { x: 545.5, z: 1126 },
    ],
    trough: { x: 534.8, z: 1121 },
  },
];

/** Orchards: rows of fruit trees (`tree_oak`, small) on a parallelogram, `along` × `across` metres. */
export const ORCHARDS: readonly {
  id: string;
  origin: Point;
  /** Row direction and the step between rows (m). */
  along: Point;
  across: Point;
  columns: number;
  rows: number;
}[] = [
  // Sady Zářečí, behind the suburb.
  {
    id: 'suburb',
    origin: { x: 659, z: 1346 },
    along: { x: 7, z: 0.6 },
    across: { x: -0.4, z: 7 },
    columns: 5,
    rows: 4,
  },
  // The orchards the wasps took over (mob areas harbor_vale_2 and harbor_vale_4).
  {
    id: 'vale',
    origin: { x: 583, z: 1112 },
    along: { x: 7.5, z: 1.4 },
    across: { x: -1.2, z: 7.5 },
    columns: 4,
    rows: 6,
  },
  {
    id: 'hill',
    origin: { x: 683, z: 1110 },
    along: { x: 7.5, z: -1.2 },
    across: { x: 1.1, z: 7.5 },
    columns: 5,
    rows: 5,
  },
];

/**
 * Tree avenues along a road (`SOUTH_ROADS` id), arc lengths in metres. The one from the pass starts
 * below the viewpoint, so the first look out of Kupecká soutěska is open.
 */
export const AVENUES: readonly { road: string; from: number; to: number }[] = [
  { road: 'harbor_road', from: 372, to: 462 },
  { road: 'salt_road', from: 8, to: 45 },
  { road: 'cliff_road', from: 60, to: 80 },
];

/** Hills of the open land (m above the rolling base): the mill stands on one, so it is seen. */
export const HILLS: readonly { x: number; z: number; radius: number; height: number }[] = [
  { x: 408, z: 1192, radius: 78, height: 4.6 },
  { x: 700, z: 1136, radius: 74, height: 4 },
  { x: 566, z: 1120, radius: 58, height: 2.4 },
  { x: 372, z: 1360, radius: 56, height: 2.6 },
];
/** Rock of the lighthouse: flat top `height` within `flat` m, cliffs to the sea. */
export const BEACON_ROCK = { x: 709, z: 1426, flat: 14, height: 5.2, fall: 0.085 } as const;
/** Stříbrný pád: the river leaves the ridge over a cliff (foot of the fall, facing south). */
export const SILVER_FALLS = { x: 640, z: 1060, width: 8, height: 16, poolRadius: 9 } as const;

export const SOUTH_MOB_AREAS: readonly { name: string; area: Rect }[] = [
  { name: 'harbor_vale_1', area: rect(360, 1084, 440, 1150) },
  { name: 'harbor_vale_2', area: rect(556, 1086, 612, 1182) },
  { name: 'harbor_vale_3', area: rect(332, 1332, 388, 1396) },
  { name: 'harbor_vale_4', area: rect(672, 1080, 732, 1182) },
];

/**
 * Circle spawns of stage 2 (`spawns` of the zone YAML then): the ground stays open and reachable.
 * The peaceful ones may lie beside roads and fields. M4.18: one line per spawn, two for a mixed group.
 */
export const SOUTH_SPAWN_CIRCLES: readonly { mob: string; at: Point; radius: number }[] = [
  { mob: 'vale_doe', at: { x: 466, z: 1116 }, radius: 12 },
  { mob: 'grain_vole', at: { x: 590, z: 1206 }, radius: 8 },
  { mob: 'grain_vole', at: { x: 404, z: 1236 }, radius: 12 },
  { mob: 'vale_doe', at: { x: 404, z: 1352 }, radius: 12 },
  { mob: 'vale_doe', at: { x: 716, z: 1256 }, radius: 8 },
  { mob: 'vale_boar', at: { x: 466, z: 1116 }, radius: 12 },
  { mob: 'grain_vole', at: { x: 404, z: 1236 }, radius: 12 },
  { mob: 'vale_doe', at: { x: 404, z: 1352 }, radius: 12 },
  { mob: 'vale_doe', at: { x: 731, z: 1445 }, radius: 12 },
  { mob: 'grain_vole', at: { x: 731, z: 1445 }, radius: 12 },
  { mob: 'vale_doe', at: { x: 713, z: 1349 }, radius: 12 },
  { mob: 'grain_vole', at: { x: 713, z: 1349 }, radius: 12 },
  { mob: 'vale_doe', at: { x: 488, z: 1205 }, radius: 12 },
  { mob: 'grain_vole', at: { x: 488, z: 1205 }, radius: 12 },
  { mob: 'vale_doe', at: { x: 503, z: 1049 }, radius: 12 },
  { mob: 'grain_vole', at: { x: 503, z: 1049 }, radius: 12 },
  { mob: 'vale_doe', at: { x: 335, z: 1265 }, radius: 12 },
  { mob: 'orchard_wasp', at: { x: 335, z: 1265 }, radius: 12 },
  { mob: 'vale_boar', at: { x: 338, z: 1199 }, radius: 12 },
  { mob: 'grain_vole', at: { x: 338, z: 1199 }, radius: 12 },
  { mob: 'vale_doe', at: { x: 410, z: 1292 }, radius: 12 },
  { mob: 'grain_vole', at: { x: 410, z: 1292 }, radius: 12 },
  { mob: 'stray_bull', at: { x: 512, z: 1148 }, radius: 12 },
  { mob: 'vale_doe', at: { x: 512, z: 1148 }, radius: 12 },
  { mob: 'stray_bull', at: { x: 737, z: 1301 }, radius: 12 },
  { mob: 'grain_vole', at: { x: 737, z: 1301 }, radius: 12 },
  { mob: 'stray_bull', at: { x: 434, z: 1193 }, radius: 12 },
  { mob: 'vale_doe', at: { x: 434, z: 1193 }, radius: 12 },
  { mob: 'vale_doe', at: { x: 518, z: 1097 }, radius: 12 },
  { mob: 'grain_vole', at: { x: 518, z: 1097 }, radius: 12 },
  { mob: 'stray_bull', at: { x: 734, z: 1394 }, radius: 12 },
  { mob: 'grain_vole', at: { x: 734, z: 1394 }, radius: 12 },
  { mob: 'grain_vole', at: { x: 386, z: 1187 }, radius: 12 },
  { mob: 'orchard_wasp', at: { x: 386, z: 1187 }, radius: 12 },
];

/** Must equal `waystones` / `respawn_points` of content/zones/greenhollow.yaml (z ≥ 1024). */
export const SOUTH_WAYSTONES: readonly { id: string; x: number; z: number }[] = [
  { id: 'kotvin', x: 508, z: 1299 },
];
export const SOUTH_RESPAWN_POINTS: readonly { id: string; point: Point }[] = [
  { id: 'kotvin', point: { x: 514, z: 1303.5 } },
];

/** Boards of R1; texts `sign.*` in content/i18n/cs.coast.yaml. The first one stands in the north. */
export const SOUTH_SIGNPOSTS: readonly WorldSignpost[] = [
  {
    name: 'Mohyly jih',
    at: { x: 476, z: 772 },
    boards: [{ labelKey: 'sign.to_harbor_vale', toward: { x: 486, z: 850 } }],
  },
  {
    name: 'Kupecká soutěska (south side)',
    at: { x: 508, z: 1066 },
    boards: [{ labelKey: 'sign.to_kotvin', toward: { x: 512, z: 1120 } }],
  },
  {
    name: 'Mill fork',
    at: { x: 528, z: 1166 },
    boards: [{ labelKey: 'sign.to_kotvin', toward: { x: 522, z: 1205 } }],
  },
  {
    name: 'Zářečí bridge',
    at: { x: 650, z: 1303.5 },
    boards: [{ labelKey: 'sign.to_zareci', toward: { x: 670, z: 1304 } }],
  },
  {
    name: 'Beacon fork',
    at: { x: 696, z: 1306 },
    boards: [{ labelKey: 'sign.to_raven_beacon', toward: { x: 703, z: 1340 } }],
  },
];
