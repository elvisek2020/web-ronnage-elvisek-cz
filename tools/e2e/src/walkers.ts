/**
 * M6.5 (ADR 0085, docs/milestones/M6.5.md §3.12): two people of the content who walk, and where they are. This tool speaks only
 * the protocol, so it reckons from the timetable and what the server says (`walkers`), straight from stop to stop: near enough
 * to go there, never the exact place. Pure; walkers.test.ts compares the numbers with content/.
 */
import type { WalkerEntry } from '@ronnage/protocol';
import { distance, type Point } from './movement';

export interface WalkerStop extends Point {
  id: string;
  /** Waystone beside it (staff travel). */
  waystone: string;
}
export interface WalkerPlan {
  npcId: string;
  speedMps: number;
  /** Its way is this much longer than the straight line. */
  detour: number;
  /** The first one is where the day begins and ends. */
  stops: readonly [WalkerStop, WalkerStop];
  /** Hours of the game day at which it leaves, to and fro. */
  departs: readonly number[];
}

export const WALKER_CONTENT = {
  /** `visuals.atmosphere.day_length_s`. */
  dayS: 2880,
  /** `balance.npc.walk.min_stay_s`. */
  minStayS: 10,
  kveta: {
    npcId: 'npc.carter_kveta',
    speedMps: 1.5,
    detour: 1.013,
    stops: [
      { id: 'lipovec', x: 84, z: 123, waystone: 'lipovec' },
      { id: 'hut', x: 476, z: 130.5, waystone: 'paseky' },
    ],
    departs: [6, 8.5, 11, 13.5, 16, 18.5],
  },
  /** Day and night on the road, for the hours at which Květa sleeps. */
  slavek: {
    npcId: 'npc.patrol_slavek',
    speedMps: 1.6,
    detour: 1.055,
    stops: [
      { id: 'sedlo', x: 791, z: 405, waystone: 'sedlo' },
      { id: 'camp', x: 819, z: 742, waystone: 'hlaska' },
    ],
    departs: [0, 3, 6, 9, 12, 15, 18, 21],
  },
  shop: 'shop.kveta_bags',
  /** Pocestný chléb, 22 × 1.15 rounded up. */
  bread: { id: 'item.road_bread', price: 26 },
} as const satisfies Record<string, unknown> & { kveta: WalkerPlan; slavek: WalkerPlan };

export interface WalkerPlace extends Point {
  /** Id of the stop where it stands, null = on the road. */
  stop: string | null;
  /** Until it arrives or leaves, as long as nobody stops it (s). */
  leftS: number;
  /** The stop it is nearer to. */
  near: WalkerStop;
}

/** Where it is at `worldMs`; `entry` = what the server said last. */
export function walkerPlace(
  { speedMps, detour, stops, departs }: WalkerPlan,
  worldMs: number,
  entry: Pick<WalkerEntry, 'delayMs' | 'heldAtMs'>,
): WalkerPlace {
  const { dayS } = WALKER_CONTENT;
  const own = ((entry.heldAtMs ?? worldMs) - entry.delayMs) / 1000;
  const nowS = ((own % dayS) + dayS) % dayS;
  const leaveS = (i: number) => ((departs[i % departs.length] ?? 0) / 24) * dayS;
  const walkS = (distance(stops[0], stops[1]) * detour) / speedMps;
  // The last departure before now; before the first one of the day it is yesterday's last one.
  let trip = departs.length - 1;
  while (trip > 0 && leaveS(trip) > nowS) trip -= 1;
  const early = leaveS(trip) > nowS;
  if (early) trip = departs.length - 1;
  const sinceS = nowS - leaveS(trip) + (early ? dayS : 0);
  const [from, to] = trip % 2 === 0 ? stops : [stops[1], stops[0]];
  if (sinceS >= walkS) {
    const nextS = leaveS(trip + 1) + (trip === departs.length - 1 ? dayS : 0);
    const leftS = nextS - leaveS(trip) - sinceS;
    return { x: to.x, z: to.z, stop: to.id, leftS, near: to };
  }
  const share = sinceS / walkS;
  return {
    x: from.x + (to.x - from.x) * share,
    z: from.z + (to.z - from.z) * share,
    stop: null,
    leftS: walkS - sinceS,
    near: share < 0.5 ? from : to,
  };
}
