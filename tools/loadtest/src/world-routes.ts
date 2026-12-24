/**
 * M6.2 `--spread` (docs/milestones/M6.2.md §13.3): bots are assigned round-robin to the nine new
 * regions of the 1 km zone (since M6.3 also to the coast of Kotvín, since M6.4 to Slaniska and Vraní útesy) and first run the roads
 * (docs/world/greenhollow-world.md §7) from the spawn to their region, then wander there as usual. Pure: the route state machine only answers
 * "where next" for the walk controller's `pickTarget`; time and the server stay outside.
 *
 * Every hop is at most `SPREAD_HOP_M` (the server refuses a `move_to` farther than 80 m), a
 * waypoint counts as reached within `SPREAD_REACH_M`, a waypoint that keeps failing (partial
 * paths, a blocked point) is skipped after `SPREAD_MAX_ATTEMPTS` requests, and after a respawn the
 * route continues from the waypoint nearest to where the bot stands (towns are respawn points).
 */
import type { Point } from './nav';

export const SPREAD_REGIONS = [
  'glades',
  'heath',
  'lake',
  'marsh',
  'dusk_forest',
  'alder_wood',
  'highland',
  'barrow_vale',
  'ash_waste',
  'harbor_vale',
  'salt_flats',
  'crow_cliffs',
] as const;
export type SpreadRegion = (typeof SPREAD_REGIONS)[number];

/** Longest hop (m) of a spread route; the server's `max_target_distance_m` is 80. */
export const SPREAD_HOP_M = 60;
/** A waypoint counts as reached within this distance (m). */
export const SPREAD_REACH_M = 4;
/** Requests per waypoint before it is skipped. */
export const SPREAD_MAX_ATTEMPTS = 5;

const GATE: Point = { x: 96, z: 136 };
const CROSSROADS: Point = { x: 150, z: 136 };
const LINDEN_GATE: Point = { x: 256, z: 136 };
const SMOLNA: Point = { x: 470, z: 130 };
const BROOK_BANK: Point = { x: 100, z: 142 };
const BROOK_GORGE: Point = { x: 108, z: 256 };
const HEATH_BRIDGE: Point = { x: 130, z: 292 };
const NAVRSI: Point = { x: 200, z: 316 };
const RAKOSNA: Point = { x: 392, z: 404 };
const BLATA: Point = { x: 158, z: 592 };
const MOHYLY: Point = { x: 466, z: 766 };

// Waypoints follow the road centrelines of the generator (tools/map-gen/src/world-layout.ts
// `ROADS`), so every point lies on a walkable road cell of the committed map.
const VIA_LINDEN_GATE = [GATE, CROSSROADS, LINDEN_GATE] as const;
const VIA_NAVRSI = [GATE, BROOK_BANK, BROOK_GORGE, HEATH_BRIDGE, NAVRSI] as const;
const VIA_RAKOSNA = [...VIA_NAVRSI, { x: 290, z: 344 }, { x: 340, z: 374 }, RAKOSNA] as const;
const VIA_BLATA = [
  ...VIA_NAVRSI,
  { x: 174, z: 330 },
  { x: 165, z: 384 },
  { x: 158, z: 448 },
  { x: 147, z: 528 },
  { x: 150, z: 566 },
  BLATA,
] as const;
const VIA_MOHYLY = [
  ...VIA_RAKOSNA,
  { x: 396, z: 440 },
  { x: 410, z: 492 },
  { x: 442, z: 538 },
  { x: 469, z: 580 },
  { x: 472, z: 660 },
  { x: 458, z: 700 },
  { x: 458, z: 740 },
  MOHYLY,
] as const;

/** Road waypoints from the spawn (Lipovec) into each region (bible §7 tables). */
export const SPREAD_ROUTES: Readonly<Record<SpreadRegion, readonly Point[]>> = {
  glades: [...VIA_LINDEN_GATE, { x: 360, z: 128 }, { x: 420, z: 130 }],
  heath: [...VIA_NAVRSI, { x: 150, z: 380 }],
  lake: [...VIA_RAKOSNA, { x: 390, z: 380 }, { x: 420, z: 368 }],
  marsh: VIA_BLATA,
  dusk_forest: [
    ...VIA_LINDEN_GATE,
    { x: 360, z: 128 },
    { x: 420, z: 130 },
    SMOLNA,
    { x: 530, z: 138 },
    { x: 568, z: 140 },
    { x: 612, z: 150 },
    { x: 660, z: 158 },
    { x: 702, z: 162 },
    { x: 726, z: 186 },
    { x: 746, z: 222 },
  ],
  alder_wood: [
    ...VIA_BLATA,
    { x: 160, z: 612 },
    { x: 138, z: 672 },
    { x: 120, z: 730 },
    { x: 112, z: 760 },
    { x: 92, z: 800 },
  ],
  highland: [
    ...VIA_RAKOSNA,
    { x: 390, z: 380 },
    { x: 420, z: 368 },
    { x: 470, z: 362 },
    { x: 520, z: 360 },
    { x: 580, z: 370 },
    { x: 640, z: 390 },
    { x: 700, z: 404 },
    { x: 742, z: 412 },
    { x: 776, z: 416 },
    { x: 792, z: 416 },
  ],
  barrow_vale: VIA_MOHYLY,
  ash_waste: [
    ...VIA_MOHYLY,
    { x: 520, z: 778 },
    { x: 580, z: 790 },
    { x: 640, z: 800 },
    { x: 700, z: 800 },
    { x: 760, z: 790 },
    { x: 794, z: 760 },
    { x: 814, z: 742 },
  ],
  // M6.3: through Kupecká soutěska and the town to its quay.
  harbor_vale: [
    ...VIA_MOHYLY,
    { x: 480, z: 800 },
    { x: 486, z: 850 },
    { x: 486, z: 920 },
    { x: 494, z: 980 },
    { x: 500, z: 1024 },
    { x: 500, z: 1070 },
    { x: 512, z: 1120 },
    { x: 524, z: 1170 },
    { x: 520, z: 1205 },
    { x: 520, z: 1285 },
    { x: 514, z: 1303 },
    { x: 520, z: 1335 },
    { x: 520, z: 1395 },
  ],
  // M6.4: from the camp in the alder wood through Olšový průlaz, past Solničky to the wreck.
  salt_flats: [
    ...VIA_BLATA,
    { x: 160, z: 612 },
    { x: 138, z: 672 },
    { x: 120, z: 730 },
    { x: 112, z: 760 },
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
    { x: 173.5, z: 1252 },
    { x: 173.5, z: 1270 },
    { x: 176, z: 1312 },
  ],
  // M6.4: past Černá Hláska through Popelný průsmyk to Podmajáčí and up to Vraní kruh.
  crow_cliffs: [
    ...VIA_MOHYLY,
    { x: 520, z: 778 },
    { x: 580, z: 790 },
    { x: 640, z: 800 },
    { x: 700, z: 800 },
    { x: 760, z: 790 },
    { x: 794, z: 760 },
    { x: 814, z: 742 },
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
    { x: 784, z: 1354 },
    { x: 804, z: 1364 },
    { x: 850, z: 1392 },
  ],
};

/** Region of bot `index` (round-robin over the regions). */
export function spreadRegionOf(index: number): SpreadRegion {
  const n = SPREAD_REGIONS.length;
  return SPREAD_REGIONS[((Math.trunc(index) % n) + n) % n] as SpreadRegion;
}

const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z);

/** Splits every segment of `route` into hops of at most `maxHopM` (from the first point on). */
export function densify(route: readonly Point[], maxHopM = SPREAD_HOP_M): Point[] {
  const out: Point[] = [];
  let prev: Point | undefined;
  for (const next of route) {
    if (!prev) {
      out.push({ ...next });
      prev = next;
      continue;
    }
    const steps = Math.max(1, Math.ceil(dist(prev, next) / maxHopM));
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      out.push({
        x: Math.round((prev.x + (next.x - prev.x) * t) * 1000) / 1000,
        z: Math.round((prev.z + (next.z - prev.z) * t) * 1000) / 1000,
      });
    }
    prev = next;
  }
  return out;
}

export interface SpreadCounters {
  region: SpreadRegion;
  /** Waypoints of the route (densified). */
  waypoints: number;
  /** Waypoints reached and skipped. */
  reached: number;
  skipped: number;
  /** The bot got to the end of its route at least once. */
  arrived: boolean;
  /** Restarts after a respawn. */
  restarts: number;
}

/** Route state of one spreading bot. */
export class SpreadRoute {
  readonly counters: SpreadCounters;
  private readonly points: Point[];
  private index = 0;
  private attempts = 0;
  /** After a respawn: resume at the nearest waypoint on the next request. */
  private resume = false;

  constructor(
    region: SpreadRegion,
    routes: Readonly<Record<SpreadRegion, readonly Point[]>> = SPREAD_ROUTES,
  ) {
    this.points = densify(routes[region]);
    this.counters = {
      region,
      waypoints: this.points.length,
      reached: 0,
      skipped: 0,
      arrived: false,
      restarts: 0,
    };
  }

  get done(): boolean {
    return this.index >= this.points.length;
  }

  /** The bot died: after its respawn the route continues from the nearest waypoint. */
  restart(): void {
    this.resume = true;
    this.counters.restarts++;
  }

  /**
   * The next target while the route lasts (null = arrived, wander freely). `from` = own position.
   */
  next(from: Point): Point | null {
    if (this.resume) {
      this.resume = false;
      let best = 0;
      let bestD = Number.POSITIVE_INFINITY;
      this.points.forEach((point, i) => {
        const d = dist(point, from);
        if (d < bestD) {
          best = i;
          bestD = d;
        }
      });
      this.index = best;
      this.attempts = 0;
    }
    while (this.index < this.points.length) {
      const target = this.points[this.index] as Point;
      if (dist(from, target) <= SPREAD_REACH_M) {
        this.index++;
        this.attempts = 0;
        this.counters.reached++;
        continue;
      }
      if (this.attempts >= SPREAD_MAX_ATTEMPTS) {
        this.index++;
        this.attempts = 0;
        this.counters.skipped++;
        continue;
      }
      this.attempts++;
      return { ...target };
    }
    this.counters.arrived = true;
    return null;
  }
}

/** Walk target picker: the route first, then `wander` (the usual random target). */
export function spreadPicker(
  route: SpreadRoute,
  wander: (from: Point) => Point,
): (from: Point) => Point {
  return (from) => route.next(from) ?? wander(from);
}
