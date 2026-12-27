/**
 * M6.3 (docs/milestones/M6.3.md §4.4, §5.1, appendix): the plan of Kotvín as typed constants, copied
 * from the checked design plan. Pure data plus the prop conventions every reader relies on:
 *
 * - a building's local +z axis is its FRONT (faces the street): `width` runs along the front, `depth`
 *   away from the street, so a house with front `e`/`w` has width = z extent of its rect;
 * - `town_wall`, `quay_wall`: `width` along the wall, local +z faces OUT of the town (to the sea);
 *   `town_gate`: `width` = the opening between its drum towers, local +z faces out;
 * - piers (`dock`): `depth` runs along the pier, local +z points out to the sea.
 *
 * Owner: W1. Ids are stable: variety is hashed from the house id (generator) or from the prop
 * position (client `townHash`), never from an array index.
 */
import { EAST_NPC_POINTS, EAST_QUEST_POINTS } from './east-layout';
import { rect, type Point, type Rect } from './layout';
import type { Front, TownBuilding } from './south-types';
import { TIDE_NPC_POINTS } from './tide-layout';
import { WEST_NPC_POINTS, WEST_QUEST_POINTS } from './west-layout';

export type { Front, TownBuilding } from './south-types';

/** Outward direction (dx, dz) of a front. */
export const FRONT_DIR: Readonly<Record<Front, readonly [number, number]>> = {
  n: [0, -1],
  s: [0, 1],
  e: [1, 0],
  w: [-1, 0],
};

/** Footprint of a building in its own frame: width along the front, depth behind it. */
export function buildingSize(building: { area: Rect; front: Front }): {
  width: number;
  depth: number;
} {
  const { area, front } = building;
  const dx = area.x1 - area.x0;
  const dz = area.z1 - area.z0;
  return front === 'n' || front === 's' ? { width: dx, depth: dz } : { width: dz, depth: dx };
}

/** Everything inside the walls lies at this height (m); the suburb at 0.8 ± 0.2. */
export const TOWN_PLATEAU_M = 0.4;
export const TOWN_WALL_THICKNESS_M = 1.8;
export const TOWN_WALL_HEIGHT_M = 6;
export const TOWN_TOWER_RADIUS_M = 4;
export const TOWN_TOWER_HEIGHT_M = 10;
/** Southern end of the walkable quay (m); the basin begins behind it. */
export const QUAY_EDGE_Z = 1404;

/** The suburb Zářečí: houses h086–h093 with their gardens. */
export const SUBURB: Rect = rect(654, 1285, 694, 1340);
/** Paved streets, the square and the quay (`cobble`). */
export const TOWN_STREETS: readonly { name: string; area: Rect }[] = [
  { name: 'Kupecká', area: rect(516, 1232, 524, 1290) },
  { name: 'Přístavní', area: rect(516, 1326, 524, 1390) },
  { name: 'Solná', area: rect(436, 1304.5, 498, 1311.5) },
  { name: 'Říční', area: rect(542, 1304.5, 616, 1311.5) },
  { name: 'Kotevní náměstí', area: rect(498, 1290, 542, 1326) },
  { name: 'Nábřeží', area: rect(438, 1390, 614, 1404) },
  { name: 'Bednářská', area: rect(442, 1263.5, 516, 1268.5) },
  { name: 'Košíkářská', area: rect(524, 1268.5, 612, 1273.5) },
  { name: 'Kovářská', area: rect(442, 1350.5, 516, 1355.5) },
  { name: 'Síťařská', area: rect(524, 1343.5, 612, 1348.5) },
  { name: 'Svatyňská', area: rect(473.5, 1242, 478.5, 1304.5) },
  { name: 'Uhelná', area: rect(480.5, 1311.5, 485.5, 1390) },
  { name: 'Tkalcovská', area: rect(563.5, 1242, 568.5, 1304.5) },
  { name: 'Rybí', area: rect(556.5, 1311.5, 561.5, 1390) },
  { name: 'Podhradební severní', area: rect(462, 1236, 600, 1242) },
  { name: 'Podhradební západní', area: rect(439, 1264, 444, 1390) },
  { name: 'Podhradební východní', area: rect(607.5, 1256, 613, 1390) },
];

/** The named buildings (§5.1). */
export const TOWN_SPECIAL: readonly TownBuilding[] = [
  // Radnice
  {
    id: 'town_hall',
    model: 'town_hall',
    area: rect(500, 1277, 514.5, 1289),
    front: 's',
    height: 13,
  },
  // Svatyně Světlé kotvy
  { id: 'temple', model: 'temple', area: rect(449, 1280, 467, 1294), front: 'e', height: 15 },
  // Hostinec U Zlaté kotvy
  { id: 'inn', model: 'inn', area: rect(543.5, 1289.5, 557.5, 1303), front: 'w', height: 11.5 },
  // Kovárna
  { id: 'smithy', model: 'smithy', area: rect(486.5, 1313.5, 497, 1323.5), front: 'e', height: 8 },
  // Zbrojnice
  {
    id: 'armoury',
    model: 'town_house',
    area: rect(543.5, 1313, 556, 1325),
    front: 'w',
    height: 10.5,
    style: 'stone_base',
    storeys: 3,
  },
  // Strážnice
  {
    id: 'guardhouse',
    model: 'town_house',
    area: rect(526.5, 1244, 538.5, 1252.5),
    front: 'w',
    height: 8.5,
    style: 'stone_base',
    storeys: 2,
  },
  // Sklad I
  {
    id: 'warehouse_1',
    model: 'warehouse',
    area: rect(446.5, 1377, 459, 1388.5),
    front: 's',
    height: 9,
  },
  // Sklad II
  {
    id: 'warehouse_2',
    model: 'warehouse',
    area: rect(460.5, 1377, 473, 1388.5),
    front: 's',
    height: 9,
  },
  // Sklad III
  {
    id: 'warehouse_3',
    model: 'warehouse',
    area: rect(562.5, 1377, 576, 1388.5),
    front: 's',
    height: 9,
  },
  // Přístavní správa
  {
    id: 'harbour_office',
    model: 'town_house',
    area: rect(526.5, 1377, 537.5, 1388.5),
    front: 's',
    height: 10,
    style: 'brick',
    storeys: 3,
  },
  // Alchymistka
  {
    id: 'alchemist',
    model: 'town_house',
    area: rect(484, 1290.5, 496, 1302.5),
    front: 'e',
    height: 9.5,
    style: 'plaster',
    storeys: 2,
  },
];

/** Houses `h001`–`h085` of the town and `h086`–`h093` of the suburb Zářečí. */
export const TOWN_HOUSES: readonly TownBuilding[] = [
  {
    id: 'h001',
    model: 'town_house',
    area: rect(462, 1244.5, 472.5, 1253),
    front: 'n',
    height: 8,
    style: 'plaster',
    storeys: 2,
  },
  {
    id: 'h002',
    model: 'town_house',
    area: rect(479, 1244.5, 486, 1253),
    front: 'n',
    height: 8,
    style: 'stone_base',
    storeys: 2,
  },
  {
    id: 'h003',
    model: 'town_house',
    area: rect(487.5, 1243.5, 496.5, 1252),
    front: 'n',
    height: 8,
    style: 'stone_base',
    storeys: 2,
  },
  {
    id: 'h004',
    model: 'town_house',
    area: rect(497, 1244, 507.5, 1252.5),
    front: 'n',
    height: 10.5,
    style: 'brick',
    storeys: 3,
  },
  {
    id: 'h005',
    model: 'town_house',
    area: rect(507.5, 1244, 515.5, 1253),
    front: 'n',
    height: 8,
    style: 'stone_base',
    storeys: 2,
  },
  {
    id: 'h006',
    model: 'town_house',
    area: rect(539.5, 1244.5, 548.5, 1252.5),
    front: 'n',
    height: 8.5,
    style: 'brick',
    storeys: 2,
  },
  {
    id: 'h007',
    model: 'town_house',
    area: rect(550, 1244, 557.5, 1252),
    front: 'n',
    height: 8,
    style: 'brick',
    storeys: 2,
  },
  {
    id: 'h008',
    model: 'town_house',
    area: rect(524.5, 1259, 532, 1267.5),
    front: 's',
    height: 11,
    style: 'brick',
    storeys: 3,
  },
  {
    id: 'h009',
    model: 'town_house',
    area: rect(532, 1259.5, 543, 1268),
    front: 's',
    height: 10.5,
    style: 'brick',
    storeys: 3,
  },
  {
    id: 'h010',
    model: 'town_house',
    area: rect(545, 1259.5, 553.5, 1267.5),
    front: 's',
    height: 8,
    style: 'plaster',
    storeys: 2,
  },
  {
    id: 'h011',
    model: 'town_house',
    area: rect(553.5, 1259.5, 561.5, 1268),
    front: 's',
    height: 8,
    style: 'brick',
    storeys: 2,
  },
  {
    id: 'h012',
    model: 'town_house',
    area: rect(479, 1269, 488, 1278),
    front: 'n',
    height: 10.5,
    style: 'stone_base',
    storeys: 3,
  },
  {
    id: 'h013',
    model: 'town_house',
    area: rect(479, 1280.5, 487, 1289.5),
    front: 'w',
    height: 10.5,
    style: 'timber',
    storeys: 3,
  },
  {
    id: 'h014',
    model: 'town_house',
    area: rect(524.5, 1274.5, 533, 1283),
    front: 'n',
    height: 10,
    style: 'stone_base',
    storeys: 3,
  },
  {
    id: 'h015',
    model: 'town_house',
    area: rect(533, 1274.5, 541, 1283),
    front: 'n',
    height: 8.5,
    style: 'stone_base',
    storeys: 2,
  },
  {
    id: 'h016',
    model: 'town_house',
    area: rect(545.5, 1274, 554.5, 1282),
    front: 'n',
    height: 8.5,
    style: 'stone_base',
    storeys: 2,
  },
  {
    id: 'h017',
    model: 'town_house',
    area: rect(554.5, 1274, 563, 1282),
    front: 'n',
    height: 10,
    style: 'brick',
    storeys: 3,
  },
  {
    id: 'h018',
    model: 'town_house',
    area: rect(569, 1275, 577, 1283.5),
    front: 'n',
    height: 8,
    style: 'timber',
    storeys: 2,
  },
  {
    id: 'h019',
    model: 'town_house',
    area: rect(584.5, 1274.5, 592.5, 1283.5),
    front: 'n',
    height: 8,
    style: 'timber',
    storeys: 2,
  },
  {
    id: 'h020',
    model: 'town_house',
    area: rect(592.5, 1274.5, 602.5, 1282),
    front: 'n',
    height: 8,
    style: 'timber',
    storeys: 2,
  },
  {
    id: 'h021',
    model: 'town_house',
    area: rect(569, 1294.5, 577, 1303),
    front: 's',
    height: 8,
    style: 'timber',
    storeys: 2,
  },
  {
    id: 'h022',
    model: 'town_house',
    area: rect(578.5, 1295.5, 586.5, 1304),
    front: 's',
    height: 8,
    style: 'plaster',
    storeys: 2,
  },
  {
    id: 'h023',
    model: 'town_house',
    area: rect(588, 1295.5, 596, 1303),
    front: 's',
    height: 8,
    style: 'stone_base',
    storeys: 2,
  },
  {
    id: 'h024',
    model: 'town_house',
    area: rect(597.5, 1295.5, 604.5, 1303.5),
    front: 's',
    height: 10,
    style: 'stone_base',
    storeys: 3,
  },
  {
    id: 'h025',
    model: 'town_house',
    area: rect(569, 1284, 577, 1292),
    front: 'w',
    height: 8,
    style: 'plaster',
    storeys: 2,
  },
  {
    id: 'h026',
    model: 'town_house',
    area: rect(598.5, 1284, 606.5, 1293),
    front: 'e',
    height: 8,
    style: 'plaster',
    storeys: 2,
  },
  {
    id: 'h027',
    model: 'town_house',
    area: rect(446, 1312.5, 457, 1322),
    front: 'n',
    height: 8,
    style: 'timber',
    storeys: 2,
  },
  {
    id: 'h028',
    model: 'town_house',
    area: rect(458.5, 1312, 465.5, 1322.5),
    front: 'n',
    height: 8.5,
    style: 'stone_base',
    storeys: 2,
  },
  {
    id: 'h029',
    model: 'town_house',
    area: rect(465.5, 1312, 476, 1321.5),
    front: 'n',
    height: 10,
    style: 'brick',
    storeys: 3,
  },
  {
    id: 'h030',
    model: 'town_house',
    area: rect(446, 1340, 456, 1349.5),
    front: 's',
    height: 8,
    style: 'timber',
    storeys: 2,
  },
  {
    id: 'h031',
    model: 'town_house',
    area: rect(464, 1340, 474, 1349.5),
    front: 's',
    height: 7.5,
    style: 'stone_base',
    storeys: 2,
  },
  {
    id: 'h032',
    model: 'town_house',
    area: rect(474, 1340, 480, 1349),
    front: 's',
    height: 8,
    style: 'plaster',
    storeys: 2,
  },
  {
    id: 'h033',
    model: 'town_house',
    area: rect(446, 1323.5, 454, 1332),
    front: 'w',
    height: 8,
    style: 'stone_base',
    storeys: 2,
  },
  {
    id: 'h034',
    model: 'town_house',
    area: rect(472, 1323.5, 480, 1331),
    front: 'e',
    height: 10.5,
    style: 'stone_base',
    storeys: 3,
  },
  {
    id: 'h035',
    model: 'town_house',
    area: rect(472, 1332.5, 480, 1339),
    front: 'e',
    height: 10,
    style: 'plaster',
    storeys: 3,
  },
  {
    id: 'h036',
    model: 'town_house',
    area: rect(486, 1340, 494, 1350),
    front: 's',
    height: 10.5,
    style: 'timber',
    storeys: 3,
  },
  {
    id: 'h037',
    model: 'town_house',
    area: rect(494, 1339.5, 502, 1349.5),
    front: 's',
    height: 8,
    style: 'plaster',
    storeys: 2,
  },
  {
    id: 'h038',
    model: 'town_house',
    area: rect(504.5, 1339.5, 514, 1349.5),
    front: 's',
    height: 10,
    style: 'timber',
    storeys: 3,
  },
  {
    id: 'h039',
    model: 'town_house',
    area: rect(507.5, 1326, 515.5, 1334.5),
    front: 'e',
    height: 8,
    style: 'timber',
    storeys: 2,
  },
  {
    id: 'h040',
    model: 'town_house',
    area: rect(524.5, 1334, 535, 1343),
    front: 's',
    height: 8,
    style: 'stone_base',
    storeys: 2,
  },
  {
    id: 'h041',
    model: 'town_house',
    area: rect(538.5, 1333, 547.5, 1342.5),
    front: 's',
    height: 11,
    style: 'brick',
    storeys: 3,
  },
  {
    id: 'h042',
    model: 'town_house',
    area: rect(547.5, 1333, 555.5, 1342.5),
    front: 's',
    height: 10.5,
    style: 'plaster',
    storeys: 3,
  },
  {
    id: 'h043',
    model: 'town_house',
    area: rect(548, 1326, 556, 1333),
    front: 'e',
    height: 10,
    style: 'plaster',
    storeys: 3,
  },
  {
    id: 'h044',
    model: 'town_house',
    area: rect(562, 1312.5, 573, 1323),
    front: 'n',
    height: 11,
    style: 'stone_base',
    storeys: 3,
  },
  {
    id: 'h045',
    model: 'town_house',
    area: rect(573, 1312.5, 584, 1322.5),
    front: 'n',
    height: 8,
    style: 'timber',
    storeys: 2,
  },
  {
    id: 'h046',
    model: 'town_house',
    area: rect(584, 1312.5, 594.5, 1322),
    front: 'n',
    height: 8,
    style: 'stone_base',
    storeys: 2,
  },
  {
    id: 'h047',
    model: 'town_house',
    area: rect(594.5, 1312, 602.5, 1322.5),
    front: 'n',
    height: 8,
    style: 'plaster',
    storeys: 2,
  },
  {
    id: 'h048',
    model: 'town_house',
    area: rect(562, 1332, 569, 1342.5),
    front: 's',
    height: 8,
    style: 'stone_base',
    storeys: 2,
  },
  {
    id: 'h049',
    model: 'town_house',
    area: rect(570, 1332.5, 578.5, 1343),
    front: 's',
    height: 8,
    style: 'plaster',
    storeys: 2,
  },
  {
    id: 'h050',
    model: 'town_house',
    area: rect(580.5, 1333, 590.5, 1343),
    front: 's',
    height: 8,
    style: 'plaster',
    storeys: 2,
  },
  {
    id: 'h051',
    model: 'town_house',
    area: rect(590.5, 1333.5, 598.5, 1342.5),
    front: 's',
    height: 8,
    style: 'stone_base',
    storeys: 2,
  },
  {
    id: 'h052',
    model: 'town_house',
    area: rect(598.5, 1332.5, 606.5, 1342),
    front: 's',
    height: 5.5,
    style: 'timber',
    storeys: 1,
  },
  {
    id: 'h053',
    model: 'town_house',
    area: rect(562, 1323.5, 570, 1330.5),
    front: 'w',
    height: 8.5,
    style: 'brick',
    storeys: 2,
  },
  {
    id: 'h054',
    model: 'town_house',
    area: rect(598.5, 1323.5, 606.5, 1330),
    front: 'e',
    height: 6,
    style: 'brick',
    storeys: 1,
  },
  {
    id: 'h055',
    model: 'town_house',
    area: rect(446, 1356.5, 454.5, 1365.5),
    front: 'n',
    height: 5.5,
    style: 'brick',
    storeys: 1,
  },
  {
    id: 'h056',
    model: 'town_house',
    area: rect(456, 1356.5, 462.5, 1366.5),
    front: 'n',
    height: 8,
    style: 'timber',
    storeys: 2,
  },
  {
    id: 'h057',
    model: 'town_house',
    area: rect(469.5, 1356.5, 478.5, 1366),
    front: 'n',
    height: 8,
    style: 'timber',
    storeys: 2,
  },
  {
    id: 'h058',
    model: 'town_house',
    area: rect(446, 1367.5, 454, 1376),
    front: 'w',
    height: 7.5,
    style: 'stone_base',
    storeys: 2,
  },
  {
    id: 'h059',
    model: 'town_house',
    area: rect(472, 1369, 480, 1375.5),
    front: 'e',
    height: 6,
    style: 'stone_base',
    storeys: 1,
  },
  {
    id: 'h060',
    model: 'town_house',
    area: rect(486, 1356.5, 494.5, 1366),
    front: 'n',
    height: 10,
    style: 'timber',
    storeys: 3,
  },
  {
    id: 'h061',
    model: 'town_house',
    area: rect(504, 1357, 513, 1366.5),
    front: 'n',
    height: 8,
    style: 'timber',
    storeys: 2,
  },
  {
    id: 'h062',
    model: 'town_house',
    area: rect(486, 1379, 496, 1388.5),
    front: 's',
    height: 10,
    style: 'timber',
    storeys: 3,
  },
  {
    id: 'h063',
    model: 'town_house',
    area: rect(496, 1378.5, 504, 1388.5),
    front: 's',
    height: 6,
    style: 'timber',
    storeys: 1,
  },
  {
    id: 'h064',
    model: 'town_house',
    area: rect(504, 1379.5, 514.5, 1388.5),
    front: 's',
    height: 8,
    style: 'stone_base',
    storeys: 2,
  },
  {
    id: 'h065',
    model: 'town_house',
    area: rect(486, 1367.5, 494, 1376.5),
    front: 'w',
    height: 10,
    style: 'plaster',
    storeys: 3,
  },
  {
    id: 'h066',
    model: 'town_house',
    area: rect(507.5, 1367.5, 515.5, 1374.5),
    front: 'e',
    height: 10,
    style: 'plaster',
    storeys: 3,
  },
  {
    id: 'h067',
    model: 'town_house',
    area: rect(524.5, 1349.5, 533, 1359.5),
    front: 'n',
    height: 10.5,
    style: 'brick',
    storeys: 3,
  },
  {
    id: 'h068',
    model: 'town_house',
    area: rect(538, 1350, 546.5, 1360),
    front: 'n',
    height: 8,
    style: 'timber',
    storeys: 2,
  },
  {
    id: 'h069',
    model: 'town_house',
    area: rect(546.5, 1350, 555.5, 1360),
    front: 'n',
    height: 8,
    style: 'timber',
    storeys: 2,
  },
  {
    id: 'h070',
    model: 'town_house',
    area: rect(538.5, 1378, 546.5, 1388.5),
    front: 's',
    height: 10,
    style: 'timber',
    storeys: 3,
  },
  {
    id: 'h071',
    model: 'town_house',
    area: rect(546.5, 1379, 553, 1388.5),
    front: 's',
    height: 8.5,
    style: 'brick',
    storeys: 2,
  },
  {
    id: 'h072',
    model: 'town_house',
    area: rect(524.5, 1360.5, 532.5, 1368),
    front: 'w',
    height: 8,
    style: 'brick',
    storeys: 2,
  },
  {
    id: 'h073',
    model: 'town_house',
    area: rect(548, 1360.5, 556, 1368.5),
    front: 'e',
    height: 8,
    style: 'brick',
    storeys: 2,
  },
  {
    id: 'h074',
    model: 'town_house',
    area: rect(548, 1370, 556, 1379),
    front: 'e',
    height: 6,
    style: 'timber',
    storeys: 1,
  },
  {
    id: 'h075',
    model: 'town_house',
    area: rect(562, 1350, 569, 1359.5),
    front: 'n',
    height: 6,
    style: 'brick',
    storeys: 1,
  },
  {
    id: 'h076',
    model: 'town_house',
    area: rect(569.5, 1349.5, 576.5, 1358.5),
    front: 'n',
    height: 8.5,
    style: 'plaster',
    storeys: 2,
  },
  {
    id: 'h077',
    model: 'town_house',
    area: rect(580.5, 1349.5, 589.5, 1359.5),
    front: 'n',
    height: 10,
    style: 'plaster',
    storeys: 3,
  },
  {
    id: 'h078',
    model: 'town_house',
    area: rect(591, 1349.5, 601.5, 1359.5),
    front: 'n',
    height: 5.5,
    style: 'stone_base',
    storeys: 1,
  },
  {
    id: 'h079',
    model: 'town_house',
    area: rect(577, 1378, 583.5, 1388),
    front: 's',
    height: 5.5,
    style: 'plaster',
    storeys: 1,
  },
  {
    id: 'h080',
    model: 'town_house',
    area: rect(583.5, 1379, 593.5, 1389),
    front: 's',
    height: 8,
    style: 'brick',
    storeys: 2,
  },
  {
    id: 'h081',
    model: 'town_house',
    area: rect(593.5, 1378, 603.5, 1388.5),
    front: 's',
    height: 6,
    style: 'timber',
    storeys: 1,
  },
  {
    id: 'h082',
    model: 'town_house',
    area: rect(562, 1360.5, 570, 1368),
    front: 'w',
    height: 6,
    style: 'stone_base',
    storeys: 1,
  },
  {
    id: 'h083',
    model: 'town_house',
    area: rect(562, 1368, 570, 1376),
    front: 'w',
    height: 8,
    style: 'brick',
    storeys: 2,
  },
  {
    id: 'h084',
    model: 'town_house',
    area: rect(598.5, 1360.5, 606.5, 1367.5),
    front: 'e',
    height: 6,
    style: 'stone_base',
    storeys: 1,
  },
  {
    id: 'h085',
    model: 'town_house',
    area: rect(598.5, 1367.5, 606.5, 1376.5),
    front: 'e',
    height: 8,
    style: 'brick',
    storeys: 2,
  },
  {
    id: 'h086',
    model: 'town_house',
    area: rect(656, 1292, 665, 1300),
    front: 's',
    height: 5.5,
    style: 'timber',
    storeys: 1,
  },
  {
    id: 'h087',
    model: 'town_house',
    area: rect(668, 1290, 676, 1298),
    front: 's',
    height: 5.5,
    style: 'timber',
    storeys: 1,
  },
  {
    id: 'h088',
    model: 'town_house',
    area: rect(680, 1287, 689, 1295),
    front: 's',
    height: 5.5,
    style: 'plaster',
    storeys: 1,
  },
  {
    id: 'h089',
    model: 'town_house',
    area: rect(658, 1314, 667, 1322),
    front: 'n',
    height: 5.5,
    style: 'brick',
    storeys: 1,
  },
  {
    id: 'h090',
    model: 'town_house',
    area: rect(671, 1314, 680, 1323),
    front: 'n',
    height: 5,
    style: 'plaster',
    storeys: 1,
  },
  {
    id: 'h091',
    model: 'town_house',
    area: rect(684, 1311, 692, 1319),
    front: 'n',
    height: 5.5,
    style: 'brick',
    storeys: 1,
  },
  {
    id: 'h092',
    model: 'town_house',
    area: rect(660, 1328, 669, 1336),
    front: 'n',
    height: 6,
    style: 'timber',
    storeys: 1,
  },
  {
    id: 'h093',
    model: 'town_house',
    area: rect(674, 1330, 682, 1338),
    front: 'n',
    height: 5.5,
    style: 'brick',
    storeys: 1,
  },
];

/**
 * Sheds in the yards (front = the side with the door, the nearest free side; tuned by W1). None stands at
 * the square or beside the inn: s06, s08, s09 and s12 of the plan gave way (./south-lively, ./south-goods).
 */
export const TOWN_SHEDS: readonly TownBuilding[] = [
  { id: 's01', model: 'shed', area: rect(461.5, 1257, 465, 1260), front: 's', height: 3 },
  { id: 's02', model: 'shed', area: rect(452.5, 1257.5, 457, 1261.5), front: 's', height: 3 },
  { id: 's03', model: 'shed', area: rect(503, 1255, 508, 1258.5), front: 's', height: 3 },
  { id: 's04', model: 'shed', area: rect(488.5, 1257.5, 492.5, 1261.5), front: 's', height: 3 },
  { id: 's05', model: 'shed', area: rect(482, 1256.5, 485, 1260), front: 's', height: 3 },
  { id: 's07', model: 'shed', area: rect(491, 1274, 494, 1277), front: 's', height: 3 },
  { id: 's10', model: 'shed', area: rect(590.5, 1287, 594.5, 1290.5), front: 's', height: 3 },
  { id: 's11', model: 'shed', area: rect(463, 1328.5, 468, 1332), front: 's', height: 3 },
  { id: 's13', model: 'shed', area: rect(590, 1326.5, 593, 1331), front: 's', height: 3 },
  { id: 's14', model: 'shed', area: rect(474.5, 1382, 478.5, 1386.5), front: 's', height: 3 },
  { id: 's15', model: 'shed', area: rect(458, 1368.5, 462, 1372), front: 's', height: 3 },
  { id: 's16', model: 'shed', area: rect(499.5, 1371, 504.5, 1374), front: 's', height: 3 },
  { id: 's17', model: 'shed', area: rect(497, 1364.5, 500.5, 1368.5), front: 's', height: 3 },
  { id: 's18', model: 'shed', area: rect(536.5, 1370, 539.5, 1373.5), front: 's', height: 3 },
  { id: 's19', model: 'shed', area: rect(535.5, 1363.5, 540.5, 1367.5), front: 's', height: 3 },
  { id: 's20', model: 'shed', area: rect(589, 1367.5, 594, 1371), front: 's', height: 3 },
  { id: 's21', model: 'shed', area: rect(575.5, 1371, 580, 1375), front: 's', height: 3 },
];

/** Outside the walls: the farm at the salt road (its yard and fences: ./south-land). */
export const OUTSKIRT_BUILDINGS: readonly TownBuilding[] = [
  {
    id: 'farm_house',
    model: 'town_house',
    area: rect(400, 1260.5, 410, 1268.5),
    front: 's',
    height: 5.5,
    style: 'timber',
    storeys: 1,
  },
  { id: 'farm_barn', model: 'shed', area: rect(412, 1265, 419, 1272), front: 's', height: 4.6 },
  {
    id: 'farm_stable',
    model: 'shed',
    area: rect(395.5, 1271, 401.5, 1275.5),
    front: 'e',
    height: 3.2,
  },
  { id: 'mill_shed', model: 'shed', area: rect(404, 1179, 409, 1183), front: 's', height: 3 },
];

/** Wall lines (centre lines); the sea side is open. */
export const TOWN_WALL_LINES: readonly (readonly Point[])[] = [
  [
    { x: 468, z: 1232 },
    { x: 592, z: 1232 },
    { x: 616, z: 1256 },
    { x: 616, z: 1404 },
  ],
  [
    { x: 436, z: 1404 },
    { x: 436, z: 1264 },
    { x: 468, z: 1232 },
  ],
];

/** True inside the walls (their centre lines), the quay included. */
export function insideWalls(x: number, z: number): boolean {
  return (
    x > 436 && x < 616 && z > 1232 && z < QUAY_EDGE_Z && x + z > 436 + 1264 && x - z < 592 - 1232
  );
}

/** Gates: centre, opening (m) and the side they open to. */
export const TOWN_GATES: readonly { id: string; at: Point; opening: number; out: Front }[] = [
  // Horní brána
  { id: 'upper_gate', at: { x: 520, z: 1232 }, opening: 10, out: 'n' },
  // Solná brána
  { id: 'salt_gate', at: { x: 436, z: 1308 }, opening: 9, out: 'w' },
  // Říční brána
  { id: 'river_gate', at: { x: 616, z: 1308 }, opening: 9, out: 'e' },
];

export const TOWN_TOWERS: readonly Point[] = [
  { x: 468, z: 1232 },
  { x: 592, z: 1232 },
  { x: 616, z: 1256 },
  { x: 436, z: 1264 },
  { x: 436, z: 1404 },
  { x: 616, z: 1404 },
  { x: 616, z: 1354 },
  { x: 436, z: 1356 },
  { x: 556, z: 1232 },
  { x: 488, z: 1232 },
];

/** Pier centre lines (x, multiples of 4 m = height samples), z QUAY_EDGE_Z to PIER_END_Z. */
export const PIERS_X = [472, 516, 560] as const;
export const PIER_HALF_WIDTH_M = 3;
export const PIER_END_Z = 1440;
/** Height (m) of the pier decks behind their ramp: 0.2 m above the sea. */
export const PIER_DECK_M = -0.8;

/** Market stalls: ten on the square, three fish stalls on the quay (front = the counter). */
export const TOWN_STALLS: readonly { area: Rect; front: Front }[] = [
  { area: rect(503, 1321, 506, 1323), front: 'n' },
  { area: rect(510, 1321, 513, 1323), front: 'n' },
  { area: rect(527, 1321, 530, 1323), front: 'n' },
  { area: rect(534, 1321, 537, 1323), front: 'n' },
  { area: rect(527, 1314, 530, 1316), front: 's' },
  { area: rect(534, 1314, 537, 1316), front: 's' },
  { area: rect(527.5, 1292, 530.5, 1294), front: 's' },
  { area: rect(534.5, 1292, 537.5, 1294), front: 's' },
  { area: rect(503.5, 1312.5, 506.5, 1314.5), front: 'n' },
  { area: rect(510, 1312.5, 513, 1314.5), front: 'n' },
  { area: rect(570.5, 1398, 573.5, 1400), front: 'n' },
  { area: rect(578.5, 1398, 581.5, 1400), front: 'n' },
  { area: rect(586.5, 1398, 589.5, 1400), front: 'n' },
];

/** The giant anchor fountain in the middle of Kotevní náměstí. */
export const FOUNTAIN = { x: 520, z: 1308, radius: 2.6 } as const;
export const LIGHTHOUSE = { x: 712, z: 1432, radius: 5, height: 26 } as const;
export const WINDMILL = { x: 412, z: 1192, radius: 4.5, height: 14 } as const;
export const CRANE = { x: 488, z: 1402.5 } as const;
/** The Zářečí bridge over the Stříbrnice (deck rect). */
export const RIVER_BRIDGE: Rect = rect(626, 1304.5, 650, 1311.5);
/**
 * Boats: two sailing boats in the harbour (one alongside the quay under the crane, one at anchor between
 * the piers, turned so its sails are seen from the bay), three out in the bay, rowing boats at the piers and
 * the quay, mooring buoys. `turn` = degrees added to the bow direction.
 */
export const BOATS: readonly {
  at: Point;
  style: 'boat_small' | 'boat_sail' | 'boat_buoys';
  bow: Front;
  turn?: number;
}[] = [
  { at: { x: 470, z: 1470 }, style: 'boat_sail', bow: 'e' },
  { at: { x: 590, z: 1482 }, style: 'boat_sail', bow: 'w' },
  { at: { x: 648, z: 1468 }, style: 'boat_sail', bow: 'n' },
  { at: { x: 491, z: 1407.4 }, style: 'boat_sail', bow: 'e' },
  { at: { x: 537.5, z: 1420 }, style: 'boat_sail', bow: 'w', turn: 32 },
  { at: { x: 466.2, z: 1418 }, style: 'boat_small', bow: 's' },
  { at: { x: 477.8, z: 1428 }, style: 'boat_small', bow: 's' },
  { at: { x: 478.2, z: 1418.6 }, style: 'boat_small', bow: 'n', turn: 8 },
  { at: { x: 510.2, z: 1416 }, style: 'boat_small', bow: 's' },
  { at: { x: 509.8, z: 1427.4 }, style: 'boat_small', bow: 'n', turn: -7 },
  { at: { x: 521.9, z: 1421.2 }, style: 'boat_small', bow: 's', turn: 6 },
  { at: { x: 521.9, z: 1435.4 }, style: 'boat_small', bow: 'n' },
  { at: { x: 527.6, z: 1430.6 }, style: 'boat_small', bow: 'e', turn: 35 },
  { at: { x: 554.2, z: 1420 }, style: 'boat_small', bow: 's' },
  { at: { x: 565.8, z: 1430 }, style: 'boat_small', bow: 'n' },
  { at: { x: 549, z: 1407.6 }, style: 'boat_small', bow: 'e' },
  { at: { x: 594, z: 1407.8 }, style: 'boat_small', bow: 'e' },
  { at: { x: 542, z: 1452 }, style: 'boat_small', bow: 's' },
  { at: { x: 428, z: 1438 }, style: 'boat_small', bow: 'w' },
  { at: { x: 504, z: 1440.5 }, style: 'boat_buoys', bow: 'e', turn: 18 },
  { at: { x: 534, z: 1446 }, style: 'boat_buoys', bow: 'w', turn: -24 },
  { at: { x: 584, z: 1424 }, style: 'boat_buoys', bow: 's', turn: 30 },
];

/** People and quest objects of stage 2: the ground here stays free and reachable (id: position). */
export const SOUTH_NPC_POINTS: Readonly<Record<string, Point>> = {
  smith_krystof: { x: 499.5, z: 1318.5 },
  armourer_marketa: { x: 518, z: 1331.5 },
  alchemist_stela: { x: 490, z: 1305.3 },
  innkeeper_matous: { x: 541, z: 1298.5 },
  trader_nela: { x: 517.5, z: 1262.5 },
  mayor_ctirad: { x: 505, z: 1291.5 },
  captain_vendula: { x: 523, z: 1239.5 },
  harbormaster_vavrinec: { x: 532, z: 1391.5 },
  priestess_judita: { x: 470, z: 1287 },
  fishmonger_alois: { x: 580, z: 1402 },
  boatman_ondra: { x: 516, z: 1434 },
  farmer_vojta: { x: 676, z: 1306.5 },
  keeper_prokop: { x: 705.5, z: 1421 },
  // M6.5: the watch outside the three gates.
  guard_simon: { x: 513.5, z: 1224.5 },
  guard_dobromila: { x: 526.5, z: 1224.5 },
  guard_kvido: { x: 426, z: 1302.3 },
  guard_milada: { x: 621, z: 1303 },
  // M6.5: first stops of those who walk (the other stops are in the zone file).
  salter_vilem: { x: 500, z: 1308 },
  gatherer_tonka: { x: 667, z: 1309 },
  ...WEST_NPC_POINTS,
  ...EAST_NPC_POINTS,
  ...TIDE_NPC_POINTS,
};
export const SOUTH_QUEST_POINTS: Readonly<Record<string, readonly Point[]>> = {
  sea_lantern: [
    { x: 444, z: 1393 },
    { x: 466, z: 1398 },
    { x: 500, z: 1393 },
    { x: 546, z: 1393 },
    { x: 596, z: 1393 },
    { x: 472, z: 1430 },
  ],
  beacon_lens: [{ x: 716, z: 1424.5 }],
  ...WEST_QUEST_POINTS,
  ...EAST_QUEST_POINTS,
};
