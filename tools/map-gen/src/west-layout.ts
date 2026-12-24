/**
 * M6.4 layout of Slaniska (docs/milestones/M6.4.md §6), the west of the coast: x 0–326, z 1024–1536. Data only; painted by
 * ./west, joined to the lists of the coast in ./south-layout. content/zones/greenhollow.yaml, content/quests/coast_west.yaml
 * and the test ./south-people.test.ts rely on these coordinates: change them together.
 *
 * Owner: W1.
 */
import { rect, type Point, type Rect } from './layout';
import type { SouthRoad, SouthSpawnCircle, TownBuilding } from './south-types';
import type { WorldSignpost } from './world-layout';

/** Osada Solničky: a small square, five low houses, the stone in the north-east. */
export const SOLNICKY = { rect: rect(150, 1226, 190, 1266), level: 1.1 } as const;

const house = (
  id: string,
  area: Rect,
  front: TownBuilding['front'],
  height: number,
): TownBuilding => ({ id, model: 'town_house', area, front, height, style: 'plaster', storeys: 1 });
export const WEST_BUILDINGS: readonly TownBuilding[] = [
  house('w01', rect(152, 1228, 160, 1236), 'e', 5),
  house('w02', rect(151.5, 1239.5, 159.5, 1246.5), 'e', 5),
  house('w03', rect(152, 1250, 161, 1258), 'e', 5.2),
  house('w04', rect(161.5, 1257, 169.5, 1265), 'n', 5),
  house('w05', rect(177.5, 1257, 186, 1265), 'n', 5.2),
];

/** Roads (dirt band, verge) besides the pass road, which ends in the village. */
export const WEST_ROADS: readonly SouthRoad[] = [
  {
    // From the landing of the salt road (./south-layout `salt_road`) on to the wreck.
    id: 'wreck_path',
    points: [
      { x: 173.5, z: 1252 },
      { x: 173.5, z: 1270 },
      { x: 176, z: 1312 },
      { x: 186, z: 1358 },
      { x: 200, z: 1404 },
      { x: 209, z: 1434 },
    ],
  },
];

/** Solné pánve: 6 × 4 shallow basins, dykes of `salt` between them, a way round. */
export const SALT_PANS = {
  origin: { x: 57.25, z: 1262 },
  columns: 6,
  rows: 4,
  pitch: { x: 14, z: 15 },
  size: { x: 11.5, z: 12.5 },
  /** Level of the dykes and depth of the bed below it (m). */
  level: 0.75,
  bed: 0.5,
  /** The works with their apron of crust. */
  area: rect(52, 1257, 143, 1324),
} as const;

/** Hut of the salters at the eastern end of the works. */
export const SALT_HUT: TownBuilding = {
  id: 'w06',
  model: 'shed',
  area: rect(146, 1297, 151.5, 1303),
  front: 'w',
  height: 3.2,
};

/** Vrak Bludice: she lies on her side on the beach, the stern (and her log) towards the land. */
export const WRECK = { x: 221, z: 1447, rotationDeg: 118, width: 8, depth: 22, height: 7 } as const;
/**
 * Half width (m) of the hull at the knee, along her length (`v` = local z, the stern at + 10.4): measured on the drawn
 * geometry (`wreckHull` in apps/client/src/render/town/shipwreck.ts).
 */
export const WRECK_HULL: readonly (readonly [v: number, half: number])[] = [
  [-10.6, 0.6],
  [-8.5, 1.5],
  [-4.8, 2.4],
  [-1, 2.95],
  [4.8, 2.9],
  [10.6, 2.45],
];

export const WEST_MOB_AREAS: readonly { name: string; area: Rect }[] = [
  { name: 'salt_flats_1', area: rect(38, 1112, 114, 1172) },
  { name: 'salt_flats_2', area: rect(212, 1130, 290, 1190) },
  { name: 'salt_flats_3', area: rect(32, 1348, 120, 1424) },
  { name: 'salt_flats_4', area: rect(222, 1308, 306, 1384) },
  { name: 'salt_flats_5', area: rect(36, 1446, 138, 1490) },
];

/** Round groups (docs/milestones/M6.4.md §8): one line per spawn, two for a mixed group. */
export const WEST_SPAWN_CIRCLES: readonly SouthSpawnCircle[] = [
  { mob: 'brine_boar', at: { x: 81, z: 1220 }, radius: 12 },
  { mob: 'brine_crab', at: { x: 81, z: 1220 }, radius: 12 },
  { mob: 'brine_crab', at: { x: 216, z: 1244 }, radius: 12 },
  { mob: 'brine_frog', at: { x: 270, z: 1247 }, radius: 12 },
  { mob: 'brine_crab', at: { x: 183, z: 1424 }, radius: 12 },
  { mob: 'brine_frog', at: { x: 168, z: 1349 }, radius: 12 },
  { mob: 'salt_viper', at: { x: 45, z: 1283 }, radius: 12 },
  { mob: 'brine_frog', at: { x: 45, z: 1283 }, radius: 12 },
  { mob: 'brine_crab', at: { x: 117, z: 1049 }, radius: 12 },
  { mob: 'brine_boar', at: { x: 273, z: 1040 }, radius: 12 },
  { mob: 'brine_crab', at: { x: 273, z: 1040 }, radius: 12 },
  { mob: 'salt_viper', at: { x: 255, z: 1421 }, radius: 12 },
  { mob: 'brine_crab', at: { x: 255, z: 1421 }, radius: 12 },
  { mob: 'brine_frog', at: { x: 176, z: 1108 }, radius: 12 },
  { mob: 'brine_crab', at: { x: 149, z: 1195 }, radius: 12 },
  { mob: 'brine_frog', at: { x: 155, z: 1285 }, radius: 12 },
  { mob: 'tide_hornet', at: { x: 293, z: 1096 }, radius: 12 },
  { mob: 'brine_frog', at: { x: 293, z: 1096 }, radius: 12 },
  { mob: 'brine_boar', at: { x: 200, z: 1060 }, radius: 12 },
  { mob: 'brine_frog', at: { x: 200, z: 1060 }, radius: 12 },
  { mob: 'salt_viper', at: { x: 59, z: 1051 }, radius: 12 },
  { mob: 'brine_crab', at: { x: 59, z: 1051 }, radius: 12 },
  { mob: 'brine_crab', at: { x: 209, z: 1282 }, radius: 12 },
];

export const WEST_WAYSTONES = [{ id: 'solnicky', x: 180, z: 1236 }] as const;
export const WEST_RESPAWN_POINTS = [{ id: 'solnicky', point: { x: 170, z: 1246 } }] as const;

export const WEST_NPC_POINTS: Readonly<Record<string, Point>> = {
  trader_blazena: { x: 172, z: 1250 },
  elder_ambroz: { x: 166, z: 1238 },
};
export const WEST_QUEST_POINTS: Readonly<Record<string, readonly Point[]>> = {
  salt_marks: [
    { x: 70, z: 1275.75 },
    { x: 98, z: 1290.75 },
    { x: 126, z: 1305.75 },
    { x: 84, z: 1305.75 },
  ],
  ships_log: [{ x: 214, z: 1436.5 }],
};

export const WEST_SIGNPOSTS: readonly WorldSignpost[] = [
  {
    name: 'Olšová stezka, fork to Olšový průlaz (north side)',
    at: { x: 99, z: 803 },
    boards: [{ labelKey: 'sign.to_salt_flats', toward: { x: 106, z: 826 } }],
  },
  {
    name: 'Olšový průlaz (south side)',
    at: { x: 141, z: 1074 },
    boards: [
      { labelKey: 'sign.to_solnicky', toward: { x: 148, z: 1120 } },
      { labelKey: 'sign.to_alder_wood', toward: { x: 133, z: 1024 } },
    ],
  },
  {
    name: 'Solná cesta (border of the meadows)',
    at: { x: 340, z: 1282.5 },
    boards: [
      { labelKey: 'sign.to_salt_flats', toward: { x: 300, z: 1272 } },
      { labelKey: 'sign.to_kotvin', toward: { x: 400, z: 1306 } },
    ],
  },
  {
    name: 'Solničky east',
    at: { x: 196, z: 1246 },
    boards: [
      { labelKey: 'sign.to_solnicky', toward: { x: 176, z: 1248 } },
      { labelKey: 'sign.to_kotvin', toward: { x: 262, z: 1262 } },
    ],
  },
];
