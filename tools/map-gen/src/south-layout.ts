/**
 * M6.3 layout of the southern coast of `zone.greenhollow` (docs/milestones/M6.3.md §2, §4, ADR 0052):
 * the zone grows south from 1024 × 1024 m to 1024 × 1536 m. `ROWS`, `WORLD_SIZE_M` and
 * `HEIGHT_SAMPLES` of the old generator keep their values and mean the frozen north block; the
 * constants here describe the whole zone and the new strip z ≥ 1024. Kotvín itself: ./south-town.
 *
 * M6.4 (docs/milestones/M6.4.md): the coast in its full width. Slaniska (./west-layout) and Vraní útesy (./east-layout) keep
 * their own data; their lists are joined here at the end of each list.
 */
import { MAP_CELL_SIZE_M } from '@ronnage/content-schema';
import { rect, type Point, type Rect } from './layout';
import {
  EAST_MOB_AREAS,
  EAST_RESPAWN_POINTS,
  EAST_ROADS,
  EAST_SIGNPOSTS,
  EAST_SPAWN_CIRCLES,
  EAST_WAYSTONES,
} from './east-layout';
import { PASS_ROADS_SOUTH } from './pass-roads';
import type { SouthRoad, SouthSpawnCircle } from './south-types';
import {
  WEST_MOB_AREAS,
  WEST_RESPAWN_POINTS,
  WEST_ROADS,
  WEST_SIGNPOSTS,
  WEST_SPAWN_CIRCLES,
  WEST_WAYSTONES,
} from './west-layout';
import { TIDE_RESPAWN_POINTS, TIDE_WAYSTONES } from './tide-layout';
import { WORLD_SIZE_M, type WorldSignpost } from './world-layout';

/** Whole zone (metres), its nav rows and height sample rows (columns are those of the north). */
export const ZONE_WIDTH_M = WORLD_SIZE_M;
export const ZONE_DEPTH_M = 2048;
export const ZONE_ROWS = ZONE_DEPTH_M / MAP_CELL_SIZE_M;
export const ZONE_HEIGHT_ROWS = ZONE_DEPTH_M / 4 + 1;
/** The new strip starts here (= the old southern edge). */
export const SOUTH_Z0 = WORLD_SIZE_M;

/** Steepest quad (rise per metre) of the old rule: land gentler than this is always open. */
export const OPEN_QUAD_SLOPE = 0.15;

/** Centre lines of the R1 roads (dirt 4.5 m, `sand` verge 1.5 m), north to south. */
export const SOUTH_ROADS: readonly SouthRoad[] = [
  // M6.4: the three roads through the hills start at z 1024 (./pass-roads).
  ...PASS_ROADS_SOUTH,
  {
    // Solná brána -> Solničky.
    id: 'salt_road',
    points: [
      { x: 436, z: 1308 },
      { x: 400, z: 1306 },
      { x: 352, z: 1292 },
      { x: 300, z: 1273 },
      { x: 262, z: 1262 },
      { x: 220, z: 1256 },
      { x: 190, z: 1249 },
      { x: 172, z: 1246 },
    ],
  },
  {
    // Říční brána -> bridge -> Zářečí -> Podmajáčí.
    id: 'cliff_road',
    points: [
      { x: 616, z: 1308 },
      { x: 664, z: 1308 },
      { x: 700, z: 1300 },
      { x: 736, z: 1304 },
      { x: 772, z: 1322 },
      { x: 784, z: 1340 },
      { x: 784, z: 1354 },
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
  ...WEST_ROADS,
  ...EAST_ROADS,
];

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

/**
 * M6.4: a ford of flat stones between the falls and the bridge of Zářečí (240 m of open meadow on both banks): the line one
 * walks, from bank to bank, and its half width.
 */
export const STRIBRNICE_FORD = {
  points: [
    { x: 632, z: 1181 },
    { x: 660, z: 1191 },
  ] as readonly Point[],
  halfWidthM: 1.75,
} as const;

/** Coast line over the whole width, x ascending: land to the north, the sea to the south (M6.4: no closed slices). */
export const COAST: readonly Point[] = [
  { x: 0, z: 1512 },
  { x: 46, z: 1507 },
  { x: 92, z: 1513 },
  { x: 138, z: 1502 },
  { x: 168, z: 1484 },
  { x: 198, z: 1465 },
  { x: 240, z: 1454 },
  { x: 300, z: 1441 },
  { x: 360, z: 1430 },
  { x: 410, z: 1418 },
  { x: 436, z: 1406 },
  { x: 616, z: 1406 },
  { x: 631, z: 1411 },
  { x: 640, z: 1424 },
  { x: 668, z: 1430 },
  { x: 700, z: 1440 },
  { x: 728, z: 1462 },
  { x: 746, z: 1485 },
  { x: 770, z: 1497 },
  { x: 804, z: 1492 },
  { x: 840, z: 1505 },
  { x: 880, z: 1512 },
  { x: 924, z: 1506 },
  { x: 962, z: 1514 },
  { x: 1000, z: 1507 },
  { x: 1024, z: 1510 },
];
/** Sea surface (m): the client reads it from the water of the edge cells (§4.2.3). */
export const SEA_LEVEL_M = -1;

/** z of the coast line at x. */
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
  { road: 'harbor_road', from: 109.93, to: 199.93 }, // arc from z 1024 on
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
  { name: 'harbor_vale_4', area: rect(672, 1094, 732, 1182) },
  ...WEST_MOB_AREAS,
  ...EAST_MOB_AREAS,
];

/**
 * Circle spawns of stage 2 (`spawns` of the zone YAML then): the ground stays open and reachable.
 * The peaceful ones may lie beside roads and fields. M4.18: one line per spawn, two for a mixed group.
 */
export const SOUTH_SPAWN_CIRCLES: readonly SouthSpawnCircle[] = [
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
  ...WEST_SPAWN_CIRCLES,
  ...EAST_SPAWN_CIRCLES,
  // M6.4: herds on the southern side of Hraniční vrchy.
  { mob: 'vale_doe', at: { x: 350, z: 1040 }, radius: 12 },
  { mob: 'grain_vole', at: { x: 350, z: 1040 }, radius: 12 },
  { mob: 'vale_doe', at: { x: 420, z: 1038 }, radius: 12 },
  { mob: 'grain_vole', at: { x: 566, z: 1038 }, radius: 12 },
  { mob: 'vale_doe', at: { x: 566, z: 1038 }, radius: 12 },
  { mob: 'stray_bull', at: { x: 712, z: 1040 }, radius: 12 },
  { mob: 'vale_doe', at: { x: 712, z: 1040 }, radius: 12 },
];

/** Must equal `waystones` / `respawn_points` of content/zones/greenhollow.yaml (z ≥ 1024). */
export const SOUTH_WAYSTONES: readonly { id: string; x: number; z: number }[] = [
  { id: 'kotvin', x: 508, z: 1299 },
  ...WEST_WAYSTONES,
  ...EAST_WAYSTONES,
  ...TIDE_WAYSTONES,
];
export const SOUTH_RESPAWN_POINTS: readonly { id: string; point: Point }[] = [
  { id: 'kotvin', point: { x: 514, z: 1303.5 } },
  ...WEST_RESPAWN_POINTS,
  ...EAST_RESPAWN_POINTS,
  ...TIDE_RESPAWN_POINTS,
];

/** Boards of the coast; texts `sign.*` in content/i18n/cs.{coast,west,east}.yaml. Those at z < 1024 stand in the old land. */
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
  ...WEST_SIGNPOSTS,
  ...EAST_SIGNPOSTS,
];
