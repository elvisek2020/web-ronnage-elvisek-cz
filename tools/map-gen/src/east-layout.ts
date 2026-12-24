/**
 * M6.4 layout of Vraní útesy (docs/milestones/M6.4.md §7), the east of the coast: x 750–1024, z 1024–1536. Data only; painted
 * by ./east, joined to the lists of the coast in ./south-layout. content/zones/greenhollow.yaml, content/quests/coast_east.yaml
 * and the test ./south-people.test.ts rely on these coordinates: change them together.
 *
 * Owner: W1.
 */
import type { Hill } from './hill-shape';
import { rect, type Point, type Rect } from './layout';
import type { SouthRoad, SouthSpawnCircle, TownBuilding } from './south-types';
import type { WorldSignpost } from './world-layout';

/** Osada Podmajáčí: a fishing hamlet on the first terrace above the meadows of Zářečí. */
export const PODMAJACI = { rect: rect(764, 1340, 804, 1380), level: 6.5 } as const;

const house = (
  id: string,
  area: Rect,
  front: TownBuilding['front'],
  height: number,
): TownBuilding => ({
  id,
  model: 'town_house',
  area,
  front,
  height,
  style: 'stone_base',
  storeys: 1,
});
export const EAST_BUILDINGS: readonly TownBuilding[] = [
  house('e01', rect(766, 1342, 775, 1350), 'e', 5.5),
  house('e02', rect(766, 1354, 774, 1362), 'e', 5.5),
  house('e03', rect(769, 1371, 778, 1379), 'n', 5.6),
  house('e04', rect(782, 1370, 791, 1379), 'n', 5.5),
  house('e05', rect(794.5, 1370, 802.5, 1379), 'n', 5.5),
];

export const EAST_ROADS: readonly SouthRoad[] = [
  {
    // Podmajáčí -> the way up to the lighthouse.
    id: 'beacon_east',
    points: [
      { x: 784, z: 1354 },
      { x: 779, z: 1366 },
      { x: 764, z: 1367.5 },
      { x: 740, z: 1398 },
      { x: 705, z: 1410 },
    ],
  },
  {
    // Up onto the cliffs and to Vraní kruh.
    id: 'raven_path',
    points: [
      { x: 784, z: 1354 },
      { x: 804, z: 1364 },
      { x: 850, z: 1392 },
      { x: 900, z: 1396 },
      { x: 936, z: 1398 },
    ],
  },
  {
    // From the road of the pass to the stone in the wind.
    id: 'ridge_path',
    points: [
      { x: 812, z: 1190 },
      { x: 860, z: 1216 },
      { x: 904, z: 1238 },
    ],
  },
];

/** Basalt steps of the plateau: low, each with a broken face and a back the ibexes graze on. */
export const BASALT_STEPS: readonly Hill[] = [
  {
    name: 'over the pass road',
    crest: [
      { x: 820, z: 1256 },
      { x: 846, z: 1263 },
      { x: 874, z: 1255 },
    ],
    height: 7,
    back: 46,
    face: { toward: 0, width: 8 },
  },
  {
    name: 'behind the stone of the cliffs',
    crest: [
      { x: 880, z: 1198 },
      { x: 914, z: 1206 },
      { x: 940, z: 1194 },
    ],
    height: 8,
    back: 54,
    face: { toward: 8, width: 9 },
  },
  {
    name: 'over Podmajáčí',
    crest: [
      { x: 824, z: 1316 },
      { x: 842, z: 1340 },
      { x: 848, z: 1364 },
    ],
    height: 6.5,
    back: 48,
    face: { toward: -64, width: 8 },
  },
  {
    name: 'south of the raven path',
    crest: [
      { x: 868, z: 1420 },
      { x: 898, z: 1417 },
      { x: 926, z: 1424 },
    ],
    height: 5,
    back: 44,
    face: { toward: 180, width: 7 },
  },
];

/** Vraní kruh: seven basalt columns round nothing. */
export const RAVEN_RING = { x: 947, z: 1399, radius: 9.5, stones: 7 } as const;

export const EAST_MOB_AREAS: readonly { name: string; area: Rect }[] = [
  { name: 'crow_cliffs_1', area: rect(874, 1132, 950, 1192) },
  { name: 'crow_cliffs_2', area: rect(752, 1172, 778, 1240) },
  { name: 'crow_cliffs_3', area: rect(852, 1288, 940, 1364) },
  { name: 'crow_cliffs_4', area: rect(836, 1424, 922, 1486) },
  { name: 'crow_cliffs_5', area: rect(948, 1198, 992, 1264) },
  { name: 'crow_boss', area: rect(950, 1454, 986, 1490) },
];

/** Round groups (docs/milestones/M6.4.md §8): one line per spawn, two for a mixed group. */
export const EAST_SPAWN_CIRCLES: readonly SouthSpawnCircle[] = [
  { mob: 'cliff_ibex', at: { x: 840, z: 1226 }, radius: 12 },
  { mob: 'basalt_shell', at: { x: 795, z: 1109 }, radius: 12 },
  { mob: 'cliff_ibex', at: { x: 795, z: 1109 }, radius: 12 },
  { mob: 'cliff_vole', at: { x: 798, z: 1403 }, radius: 12 },
  { mob: 'gale_wolf', at: { x: 975, z: 1385 }, radius: 12 },
  { mob: 'cliff_ibex', at: { x: 975, z: 1385 }, radius: 12 },
  { mob: 'basalt_shell', at: { x: 960, z: 1058 }, radius: 12 },
  { mob: 'cliff_ibex', at: { x: 960, z: 1058 }, radius: 12 },
  { mob: 'gale_wolf', at: { x: 783, z: 1463 }, radius: 12 },
  { mob: 'cliff_vole', at: { x: 783, z: 1463 }, radius: 12 },
  { mob: 'cliff_vole', at: { x: 805, z: 1294 }, radius: 12 },
  { mob: 'cliff_ibex', at: { x: 850, z: 1072 }, radius: 12 },
  { mob: 'cliff_vole', at: { x: 838, z: 1150 }, radius: 12 },
  { mob: 'cliff_vole', at: { x: 880, z: 1243 }, radius: 12 },
  { mob: 'ash_crawler', at: { x: 901, z: 1057 }, radius: 12 },
  { mob: 'cinder_beetle', at: { x: 901, z: 1057 }, radius: 12 },
  { mob: 'storm_stag', at: { x: 973, z: 1318 }, radius: 12 },
  { mob: 'cliff_ibex', at: { x: 973, z: 1318 }, radius: 12 },
  { mob: 'gale_wolf', at: { x: 775, z: 1057 }, radius: 12 },
  { mob: 'cliff_vole', at: { x: 775, z: 1057 }, radius: 12 },
  { mob: 'cliff_ibex', at: { x: 826, z: 1360 }, radius: 12 },
];

/** The camp of Libuše behind the stone of the cliffs, out of the wind of the sea. */
export const CLIFF_CAMP = {
  tents: [rect(900.3, 1250.5, 903.7, 1253.5), rect(896.3, 1244.5, 899.7, 1247.5)],
  fire: { x: 904.5, z: 1249.6 },
} as const;

/** Where Bouřný tur stands: scorched ground, and nothing in the way of the fight within `clear` metres. */
export const STORM_GROUND = { x: 968, z: 1472, radius: 14, clear: 18 } as const;

export const EAST_WAYSTONES = [
  { id: 'podmajaci', x: 796, z: 1350 },
  { id: 'utesy', x: 912, z: 1242 },
] as const;
export const EAST_RESPAWN_POINTS = [{ id: 'podmajaci', point: { x: 787, z: 1360 } }] as const;

export const EAST_NPC_POINTS: Readonly<Record<string, Point>> = {
  trader_zora: { x: 780, z: 1363 },
  trader_libuse: { x: 905, z: 1246 },
};
export const EAST_QUEST_POINTS: Readonly<Record<string, readonly Point[]>> = {};

export const EAST_SIGNPOSTS: readonly WorldSignpost[] = [
  {
    name: 'Kotelní stezka, fork to Popelný průsmyk (north side)',
    at: { x: 834, z: 781 },
    boards: [{ labelKey: 'sign.to_crow_cliffs', toward: { x: 814, z: 812 } }],
  },
  {
    name: 'Popelný průsmyk (south side)',
    at: { x: 843, z: 1088 },
    boards: [
      { labelKey: 'sign.to_podmajaci', toward: { x: 826, z: 1140 } },
      { labelKey: 'sign.to_ash_waste', toward: { x: 831, z: 1024 } },
    ],
  },
  {
    name: 'Fork to the stone of the cliffs',
    at: { x: 817, z: 1184 },
    boards: [
      { labelKey: 'sign.to_crow_stone', toward: { x: 860, z: 1216 } },
      { labelKey: 'sign.to_podmajaci', toward: { x: 800, z: 1250 } },
    ],
  },
  {
    name: 'Zářečí, border of the meadows',
    at: { x: 730, z: 1299 },
    boards: [
      { labelKey: 'sign.to_crow_cliffs', toward: { x: 772, z: 1322 } },
      { labelKey: 'sign.to_podmajaci', toward: { x: 772, z: 1322 } },
    ],
  },
  {
    name: 'Podmajáčí',
    at: { x: 789, z: 1344 },
    boards: [
      { labelKey: 'sign.to_raven_beacon', toward: { x: 740, z: 1398 } },
      { labelKey: 'sign.to_kotvin', toward: { x: 772, z: 1322 } },
    ],
  },
];
