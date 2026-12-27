/**
 * P1 (docs/milestones/T1.md §7.1, ADR 0095): the shape of Odlivové mělčiny, the bottom of the sea south of Slaniska. Banks that stay dry,
 * ridges one always runs on, shoals the water slows on, gullies with a current and Nádech, the pool that never falls dry.
 *
 * Pure functions of the seed with their own random streams (`hashInts(seed, 1050 + k)`). Lines and sea levels must equal
 * `zone.tide` of content/zones/greenhollow.yaml (./tide.test.ts); the curves and the links come from @ronnage/shared, so everybody
 * draws the same ones.
 */
import type { TideChain, TideGully, TidePoint } from '@ronnage/content-schema';
import { chainLinksOf, smoothLine } from '@ronnage/shared';
import { lerp, smoothstep } from './canvas';
import { hashInts, valueNoise } from './random';

/** Low and high water (m) = `zone.tide.sea_m`. */
export const TIDE_SEA_M: readonly [low: number, high: number] = [-1, -0.3];
/** Heights of the surfaces (m): each stays in its band, or the water would stand elsewhere than one sees. */
export const SHOAL_M = -0.7;
export const RIDGE_M = -0.42;
export const GULLY_M = -0.93;
/** From this height on a bank is dry at high water, waves included. */
export const BANK_M = -0.1;
/** The shoals run out into the sea at this height; the sea bed begins below it. */
const EDGE_M = -0.86;

/** The gullies, written from Nádech outwards = direction of the flood. */
export const TIDE_GULLIES: readonly TideGully[] = [
  {
    id: 'slaniska',
    half_m: 5.5,
    line: [
      [284, 1900],
      [262, 1846],
      [238, 1786],
      [220, 1716],
      [222, 1650],
      [236, 1590],
      [238, 1536],
      [232, 1490],
      [236, 1466],
    ],
  },
  {
    id: 'brodec',
    half_m: 6,
    line: [
      [314, 1908],
      [356, 1884],
      [410, 1864],
      [462, 1830],
      [488, 1776],
      [492, 1722],
      [482, 1690],
    ],
  },
  {
    id: 'kosa',
    half_m: 5,
    line: [
      [267, 1918],
      [222, 1908],
      [170, 1888],
      [142, 1850],
      [133, 1810],
      [128, 1782],
    ],
  },
  {
    id: 'lavice',
    half_m: 5,
    line: [
      [462, 1830],
      [516, 1822],
      [566, 1800],
      [596, 1783],
      [611, 1776],
    ],
  },
];
/** The chain of the great anchor: from the beach beside the Bludice to Nádech, and its end behind the pool. */
export const TIDE_CHAIN: TideChain = {
  line: [
    [258, 1444],
    [270, 1484],
    [296, 1540],
    [334, 1590],
    [376, 1632],
    [404, 1668],
    [402, 1718],
    [384, 1768],
    [356, 1816],
    [326, 1866],
    [304, 1903],
  ],
  tail: [
    [315, 1931],
    [341, 1937],
  ],
};
export const CHAIN_LINKS = chainLinksOf(TIDE_CHAIN);

/** Nádech: where the sea goes and where it comes from. Closed water, always. */
export const BREATH = { x: 292, z: 1926, radius: 22 } as const;

/** Edge of the shoals before its noise. In the north it touches the beach of Slaniska between the two creeks. */
const OUTLINE: readonly TidePoint[] = [
  [196, 1458],
  [246, 1436],
  [300, 1408],
  [334, 1430],
  [352, 1482],
  [388, 1540],
  [424, 1566],
  [446, 1604], // a bay between two spits
  [478, 1596],
  [506, 1618],
  [530, 1660],
  [552, 1712],
  [606, 1706],
  [668, 1690],
  [706, 1722],
  [704, 1786],
  [668, 1842],
  [606, 1862],
  [560, 1896],
  [540, 1948],
  [494, 1946],
  [464, 1976], // the spits of the south
  [430, 1998],
  [398, 1994],
  [364, 2022],
  [312, 2028],
  [270, 2006],
  [212, 1994],
  [122, 1984],
  [82, 1920],
  [58, 1838],
  [64, 1752],
  [110, 1682],
  [156, 1620],
  [178, 1556],
  [186, 1500],
];
/** Dry ways besides the chain, from Brodec to both sides and to the outermost dune. */
const RIDGES: readonly (readonly TidePoint[])[] = [
  [
    [404, 1690],
    [344, 1716],
    [286, 1744],
    [212, 1766],
    [150, 1762],
    [104, 1740],
  ],
  [
    [446, 1692],
    [506, 1746],
    [560, 1764],
    [612, 1752],
    [650, 1738],
  ],
  [
    [336, 1850],
    [356, 1888],
    [360, 1916],
    [356, 1950],
    [340, 1966],
  ],
];
/** Half width of the ridge under the chain and of the others (m), and how far they run out into the shoal. */
const CHAIN_RIDGE_M = 5;
const RIDGE_HALF_M = 3.5;
const RIDGE_FOOT_M = 2.5;

interface Bank {
  id: string;
  x: number;
  z: number;
  /** Half axes (m) and turn (rad). */
  a: number;
  b: number;
  turn: number;
  /** Height of the top (m). */
  height: number;
  /** An even top with a firm edge: a village, a place where one fights. */
  even?: true;
}
export const TIDE_BANKS: readonly Bank[] = [
  { id: 'brodec', x: 446, z: 1660, a: 42, b: 36, turn: 0, height: 1.5, even: true },
  { id: 'dvorek', x: 436, z: 1782, a: 32, b: 27, turn: 0.3, height: 0.7, even: true },
  { id: 'zpatky', x: 346, z: 1938, a: 25, b: 23, turn: 0, height: 0.55, even: true },
  { id: 'kosa', x: 94, z: 1790, a: 92, b: 27, turn: 1.42, height: 2.6 },
  { id: 'lavice', x: 664, z: 1760, a: 58, b: 34, turn: 2.2, height: 1.7 },
  { id: 'cekarna', x: 322, z: 1980, a: 74, b: 20, turn: -0.1, height: 1.6 },
  { id: 'ostruvek', x: 312, z: 1690, a: 38, b: 20, turn: 0.55, height: 0.9 },
  { id: 'loznice', x: 180, z: 1836, a: 46, b: 23, turn: 0.65, height: 1.1 },
  { id: 'prah', x: 172, z: 1700, a: 40, b: 20, turn: 1.15, height: 1 },
  { id: 'slunce', x: 428, z: 1918, a: 56, b: 27, turn: -0.5, height: 1.4 },
  { id: 'racek', x: 566, z: 1722, a: 32, b: 15, turn: 0.1, height: 0.7 },
  { id: 'zada', x: 226, z: 1958, a: 36, b: 17, turn: 0.45, height: 1.1 },
  { id: 'usta', x: 284, z: 1626, a: 28, b: 16, turn: -0.9, height: 0.6 },
  { id: 'ticho', x: 578, z: 1838, a: 36, b: 17, turn: -0.35, height: 0.8 },
  { id: 'mezi', x: 300, z: 1794, a: 34, b: 18, turn: 0.95, height: 0.7 },
  { id: 'brana', x: 312, z: 1500, a: 34, b: 15, turn: 0.75, height: 0.7 },
  { id: 'panev', x: 206, z: 1566, a: 30, b: 11, turn: 1.5, height: 0.5 },
  { id: 'cip', x: 138, z: 1960, a: 34, b: 15, turn: 0.75, height: 0.9 },
  { id: 'puk', x: 512, z: 1932, a: 26, b: 14, turn: 0.4, height: 0.6 },
  { id: 'kolik', x: 233, z: 1858, a: 19, b: 12, turn: 1.2, height: 0.5 },
  { id: 'hreben', x: 372, z: 1560, a: 28, b: 12, turn: 0.95, height: 0.5 },
];
/** Bays of open sea cut into the shoals: middle line and half width (m). */
const DEEPS: readonly (readonly [line: readonly TidePoint[], half: number])[] = [
  [
    [
      [620, 1980],
      [560, 1930],
      [516, 1884],
      [486, 1866],
    ],
    20,
  ],
  [
    [
      [20, 1640],
      [84, 1650],
      [140, 1640],
      [172, 1628],
    ],
    17,
  ],
  [
    [
      [150, 2050],
      [176, 2006],
      [182, 1950],
      [166, 1922],
    ],
    13,
  ],
  [
    [
      [575, 1592],
      [540, 1624],
      [522, 1650],
    ],
    12,
  ],
  [
    [
      [300, 2060],
      [262, 2010],
    ],
    14,
  ],
  [
    [
      [640, 1900],
      [640, 1850],
      [622, 1826],
    ],
    13,
  ],
  [
    [
      [410, 1500],
      [372, 1512],
      [348, 1530],
    ],
    11,
  ],
];
/** The water round the end of the pier of Brodec: its edge keeps its place, so the timber begins where the sand ends. */
const PIER_BAY = { x: 510, z: 1656, radius: 17 } as const;
/** Fall of the sea bed from the edge of the shoals, and its floor (m). */
const BED_SLOPE = 0.11;
const BED_FLOOR_M = -5.5;
/** Farther out than this the bed is at its floor: no distance has to be exact. */
const FAR_M = 52;
/** Largest shift of a point by the noise of the edge (m). */
const WARP_M = 24;

export type TideSurface = 'sea' | 'breath' | 'shoal' | 'gully' | 'ridge' | 'bank';
export interface TideLand {
  /** Height (m), of the sea bed too. */
  height: number;
  surface: TideSurface;
  /** The bank one stands on. */
  bank: string | null;
}
export interface TideShape {
  /** What the bottom of the sea is at a point; everything `sea` stays what the coast painted there. */
  at(x: number, z: number): TideLand;
  /** Metres inside the shoals, negative in the sea; never less than −`FAR_M`. */
  inside(x: number, z: number): number;
}

interface Box {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}
const boxOf = (points: readonly TidePoint[]): Box => ({
  x0: Math.min(...points.map(([x]) => x)),
  z0: Math.min(...points.map(([, z]) => z)),
  x1: Math.max(...points.map(([x]) => x)),
  z1: Math.max(...points.map(([, z]) => z)),
});
/** Square of the distance to a box, 0 inside. */
const boxSq = (box: Box, x: number, z: number): number => {
  const dx = Math.max(box.x0 - x, 0, x - box.x1);
  const dz = Math.max(box.z0 - z, 0, z - box.z1);
  return dx * dx + dz * dz;
};

/** Pieces of a line in one box: the distance is asked for a million cells, most of the line lies far away. */
const PIECES_A_BOX = 6;
type Track = (x: number, z: number, within: number) => number;
/** Distance (m) to a line; whatever lies farther than `within` says `within`. */
function trackOf(line: readonly TidePoint[]): Track {
  const parts: { points: readonly TidePoint[]; box: Box }[] = [];
  for (let i = 0; i + 1 < line.length; i += PIECES_A_BOX) {
    const points = line.slice(i, i + PIECES_A_BOX + 1);
    parts.push({ points, box: boxOf(points) });
  }
  return (x, z, within) => {
    let best = within * within;
    for (const { points, box } of parts) {
      if (boxSq(box, x, z) >= best) continue;
      for (let i = 1; i < points.length; i++) {
        const [ax, az] = points[i - 1] as TidePoint;
        const [bx, bz] = points[i] as TidePoint;
        const [dx, dz] = [bx - ax, bz - az];
        const along = ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1);
        const t = Math.max(0, Math.min(1, along));
        const [ex, ez] = [x - ax - dx * t, z - az - dz * t];
        best = Math.min(best, ex * ex + ez * ez);
      }
    }
    return Math.sqrt(best);
  };
}

/** Metres from the edge of the nearest line, negative on it; never more than `reach`. */
function beside(
  lines: readonly { track: Track; half: number }[],
  x: number,
  z: number,
  reach: number,
): number {
  let best = reach;
  for (const { half, track } of lines) best = Math.min(best, track(x, z, half + best) - half);
  return best;
}

/** `smoothLine` of a line that ends where it begins. */
function smoothLoop(points: readonly TidePoint[]): TidePoint[] {
  const [last, first, second] = [points.at(-1), points[0], points[1]] as TidePoint[];
  const line = smoothLine([last as TidePoint, ...points, first as TidePoint, second as TidePoint]);
  const pieces = (line.length - 1) / (points.length + 2);
  return line.slice(pieces, line.length - pieces);
}

/** Height of the bands the edges of a closed line are sorted into (m). */
const BAND_M = 8;
/** Is a point inside a closed line? Only the edges beside it are asked. */
function insideOf(loop: readonly TidePoint[]): (x: number, z: number) => boolean {
  const bands = new Map<number, (readonly [TidePoint, TidePoint])[]>();
  for (let i = 1; i < loop.length; i++) {
    const [a, b] = [loop[i - 1] as TidePoint, loop[i] as TidePoint];
    const to = Math.floor(Math.max(a[1], b[1]) / BAND_M);
    for (let k = Math.floor(Math.min(a[1], b[1]) / BAND_M); k <= to; k++) {
      const band = bands.get(k) ?? [];
      band.push([a, b]);
      bands.set(k, band);
    }
  }
  return (x, z) => {
    let inside = false;
    for (const [a, b] of bands.get(Math.floor(z / BAND_M)) ?? []) {
      if (a[1] > z !== b[1] > z && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0])
        inside = !inside;
    }
    return inside;
  };
}

/** 0 at `from`, 1 at `to`. */
const ease = (from: number, to: number, value: number) => smoothstep((value - from) / (to - from));

/**
 * The bed of Nádech falls evenly. Never steeper than this: the client draws no
 * water over a bed that falls by more than 0.45 a metre (it takes it for a waterfall), and the pool would be a pit with a puddle.
 */
const poolDepth = (metres: number) => 0.27 * metres;

export function tideShape(seed: number): TideShape {
  const stream = (k: number) => hashInts(seed, 1050 + k);
  const streams = Array.from({ length: 11 }, (_, k) => stream(k));
  /** Noise from −0.5 to 0.5. */
  const noise = (k: number, x: number, z: number, scale: number) =>
    valueNoise(streams[k] as number, x, z, scale) - 0.5;

  const loop = smoothLoop(OUTLINE);
  const [edge, isInside, around] = [trackOf(loop), insideOf(loop), boxOf(loop)];
  const deeps = DEEPS.map(([line, half]) => ({ track: trackOf(smoothLine(line)), half }));
  const gullies = TIDE_GULLIES.map(({ half_m, line }) => ({
    track: trackOf(smoothLine(line)),
    half: half_m,
  }));
  const ridges = [
    { track: trackOf(smoothLine(TIDE_CHAIN.line)), half: CHAIN_RIDGE_M },
    { track: trackOf(smoothLine(TIDE_CHAIN.tail ?? TIDE_CHAIN.line)), half: CHAIN_RIDGE_M },
    ...RIDGES.map((line) => ({ track: trackOf(smoothLine(line)), half: RIDGE_HALF_M })),
  ];
  const banks = TIDE_BANKS.map((bank) => ({
    ...bank,
    cos: Math.cos(bank.turn),
    sin: Math.sin(bank.turn),
  }));

  const inside = (x: number, z: number): number => {
    if (boxSq(around, x, z) > (FAR_M + WARP_M) ** 2) return -FAR_M;
    const wx = x + 28 * noise(0, x, z, 38) + 12 * noise(9, x, z, 21) + 8 * noise(1, x, z, 11);
    const wz = z + 28 * noise(2, x, z, 38) + 12 * noise(10, x, z, 21) + 8 * noise(3, x, z, 11);
    const metres = edge(wx, wz, FAR_M);
    let best = isInside(wx, wz) ? metres : -metres;
    for (const { track, half } of deeps) {
      const wide = half * (1.37 + 0.5 * noise(4, x, z, 30));
      best = Math.min(best, track(wx, wz, wide + FAR_M) - wide);
    }
    const bay = Math.hypot(x - PIER_BAY.x, z - PIER_BAY.z) + 4 * noise(7, x, z, 9);
    return Math.min(best, bay - PIER_BAY.radius);
  };

  /** `metres` = `inside` of the point: towards the sea a bank runs out as a beach, or it would end in a cliff. */
  const bankAt = (x: number, z: number, metres: number): { height: number; id: string } | null => {
    let best: { height: number; id: string } | null = null;
    for (const { a, b, cos, even, height, id, sin, x: cx, z: cz } of banks) {
      const across = ((x - cx) * cos + (z - cz) * sin) / a;
      const along = ((z - cz) * cos - (x - cx) * sin) / b;
      const plain = Math.sqrt(across * across + along * along);
      if (plain > 1.4) continue;
      const share = plain + noise(5, x, z, 19) * (even ? 0.16 : 0.36);
      const top = even
        ? lerp(height, SHOAL_M, ease(0.76, 1.1, share))
        : lerp(height * (0.97 + 0.5 * noise(6, x, z, 10)), SHOAL_M, ease(0.5, 1.14, share));
      const level = lerp(EDGE_M, top, ease(0, 6 + 7 * height, metres));
      if (!best || level > best.height) best = { height: level, id };
    }
    return best;
  };

  const at = (x: number, z: number): TideLand => {
    const pool = Math.hypot(x - BREATH.x, z - BREATH.z) + 5 * noise(7, x, z, 9);
    if (pool < BREATH.radius)
      return {
        height: Math.max(-7, EDGE_M - poolDepth(BREATH.radius - pool)),
        surface: 'breath',
        bank: null,
      };
    const metres = inside(x, z);
    if (metres < 0)
      return {
        height: Math.max(BED_FLOOR_M, EDGE_M - 0.04 + BED_SLOPE * metres),
        surface: 'sea',
        bank: null,
      };
    const gully = beside(gullies, x, z, 2);
    const ridge = beside(ridges, x, z, RIDGE_FOOT_M);
    let height = lerp(EDGE_M, SHOAL_M + 0.14 * noise(8, x, z, 24), ease(0, 7, metres));
    let surface: TideSurface = 'shoal';
    if (ridge < RIDGE_FOOT_M) {
      const level = lerp(RIDGE_M, height, ease(0, RIDGE_FOOT_M, ridge));
      if (level > height) {
        height = level;
        if (ridge < 0.6) surface = 'ridge';
      }
    }
    if (gully < 2 && ridge > 0.4) {
      height = lerp(GULLY_M, height, ease(-0.6, 2, gully));
      if (gully < 0.2) surface = 'gully';
    }
    const bank = bankAt(x, z, metres);
    if (!bank || bank.height <= height) return { height, surface, bank: null };
    return bank.height >= BANK_M
      ? { height: bank.height, surface: 'bank', bank: bank.id }
      : { height: bank.height, surface, bank: null };
  };
  return { at, inside };
}
