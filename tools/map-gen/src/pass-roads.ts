/**
 * M6.4 (docs/milestones/M6.4.md §3.2): the three roads through Hraniční vrchy. Data only, without imports of other layouts:
 * ./world-layout (north), ./south-layout (coast) and ./border-hills (the hills keep off them) read it.
 *
 * Owner: L1.
 */
import type { Point } from './layout';

/**
 * The roads through the chain, whole lines north to south. North of z 1024 they are ordinary roads of the old land
 * (`PASS_ROADS_NORTH` joins `ROADS`), south of it roads of the coast. `exit` = highest level of the road at z 1024 (m).
 */
export interface PassRoad {
  id: string;
  points: readonly Point[];
  exit: number;
}

export const PASS_ROADS: readonly PassRoad[] = [
  {
    // Kupecká soutěska: junction with the Mohyly road -> gorge -> Horní brána.
    id: 'harbor_road',
    exit: 16.4,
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
    // Olšový průlaz: from the Olšová stezka between the wolves -> Solničky.
    id: 'alder_gap_road',
    exit: 13.5,
    points: [
      { x: 92, z: 800 },
      { x: 106, z: 826 },
      { x: 118, z: 856 },
      { x: 130, z: 882 },
      { x: 139, z: 906 },
      { x: 138, z: 940 },
      { x: 134, z: 976 },
      { x: 133, z: 1024 },
      { x: 136, z: 1072 },
      { x: 148, z: 1120 },
      { x: 160, z: 1174 },
      { x: 168, z: 1226 },
    ],
  },
  {
    // Popelný průsmyk: from the camp at Hláska round the hounds -> Podmajáčí.
    id: 'cinder_gap_road',
    exit: 23,
    points: [
      { x: 843, z: 778 },
      { x: 824, z: 793 },
      { x: 806, z: 818 },
      { x: 790, z: 842 },
      { x: 783, z: 868 },
      { x: 783, z: 896 },
      { x: 803, z: 918 },
      { x: 824, z: 944 },
      { x: 830, z: 984 },
      { x: 831, z: 1024 },
      { x: 838, z: 1086 },
      { x: 826, z: 1140 },
      { x: 812, z: 1190 },
      { x: 800, z: 1250 },
      { x: 790, z: 1300 },
      { x: 784, z: 1340 },
    ],
  },
];

/** Splits a line at z = `z` (which it crosses once): the part north of it and the part south of it. */
export function splitAtZ(points: readonly Point[], z: number): [Point[], Point[]] {
  const k = points.findIndex((p) => p.z >= z);
  const b = points[k] as Point;
  if (b.z === z) return [points.slice(0, k + 1), points.slice(k)];
  const a = points[k - 1] as Point;
  const at = { x: a.x + ((b.x - a.x) * (z - a.z)) / (b.z - a.z), z };
  return [
    [...points.slice(0, k), at],
    [at, ...points.slice(k)],
  ];
}

/** The northern halves, appended to `ROADS` of ./world-layout. */
export const PASS_ROADS_NORTH = PASS_ROADS.map(({ id, points, exit }) => ({
  id: `${id}_north`,
  points: splitAtZ(points, 1024)[0],
  exit,
}));
/** The southern halves (`SOUTH_ROADS` of ./south-layout). */
export const PASS_ROADS_SOUTH = PASS_ROADS.map(({ id, points }) => ({
  id,
  points: splitAtZ(points, 1024)[1],
}));
