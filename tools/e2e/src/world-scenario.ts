/**
 * M6.2 E2E scenario `world` (docs/milestones/M6.2.md §13.2, ADR 0040): the constants, routes and
 * pure checks of `world.ts`. The numbers mirror content/zones/greenhollow.yaml (waystones, the
 * `highland` region) and content/balance.yaml (`world`); world.test.ts compares them.
 *
 * Routes follow the roads of docs/world/greenhollow-world.md §7 (Lipovská stezka, Pobřežní cesta).
 * Every hop of the walk is at most `WORLD_LIMITS.hopM` long (the server refuses a `move_to`
 * farther than `max_target_distance_m` 80 m as `too_far`), partial paths (160–200 m detours) are
 * simply continued, and a blocked waypoint is nudged to a nearby free point.
 */
import { randomBytes, randomInt } from 'node:crypto';
import type { DiscoveriesMessage, TravelStateMessage } from '@ronnage/protocol';
import type { E2ePlayer } from './config';
import { distance, type Point } from './movement';

/** Content the scenario relies on (checked against the YAML by world.test.ts). */
export const WORLD_CONTENT = {
  zoneId: 'zone.greenhollow',
  zoneSizeM: { width: 1024, depth: 1536 },
  spawn: { x: 60, z: 140 },
  waystones: {
    lipovec: { x: 70, z: 128 },
    navrsi: { x: 200, z: 312 },
    rakosna: { x: 400, z: 416 },
    /** M6.4: beside Zvěd Vít at the southern end of the bridge. */
    rakosna_south: { x: 463, z: 600 },
    sedlo: { x: 800, z: 440 },
    /** M6.3: the port town on the southern coast. */
    kotvin: { x: 508, z: 1299 },
    /** M6.4: the coast beside it. */
    solnicky: { x: 180, z: 1236 },
    podmajaci: { x: 796, z: 1350 },
    utesy: { x: 912, z: 1242 },
  },
  /** Stones known without discovering them (`known_by_default`). */
  knownByDefault: ['lipovec', 'kotvin'] as readonly string[],
  /** The level 12–16 region the walk ends in (`zone.areas` id `highland`). */
  highland: { x: 700, z: 300, width: 324, depth: 340, min: 12, max: 16 },
  /** balance.world */
  discoverRadiusM: 8,
  useRadiusM: 5,
  channelS: 4,
  cooldownS: 60,
  arrivalRing: { min: 2, max: 4 },
} as const;

export type WorldStone = keyof typeof WORLD_CONTENT.waystones;

/**
 * Road waypoints (metres) from the spawn to each stone. `stand` points lie 2.5 m south of the
 * stone (its own 0.6 m disc is blocked; everything within 4 m is walkable by content-build).
 */
export const WORLD_ROUTES = {
  /** Lipovská stezka: town gate → west bank of the brook → Potoční soutěska → Vřesový můstek → Návrší. */
  toNavrsi: [
    { x: 96, z: 136 },
    { x: 100, z: 142 },
    { x: 103, z: 190 },
    { x: 108, z: 256 },
    { x: 130, z: 292 },
    { x: 170, z: 306 },
  ],
  /** Lipovská stezka on to Rákosná (north of the Lipovka). */
  toRakosna: [
    { x: 240, z: 330 },
    { x: 300, z: 360 },
    { x: 350, z: 385 },
    { x: 390, z: 405 },
  ],
  /** M6.4, Mohylová cesta: Rákosná → Rákosný most → the camp of Zvěd Vít. */
  toRakosnaSouth: [
    { x: 396, z: 440 },
    { x: 410, z: 492 },
    { x: 442, z: 538 },
    { x: 467, z: 580 },
  ],
  /** Pobřežní cesta: Rákosná → north shore → the climb to the Sedlo stage. */
  toSedlo: [
    { x: 450, z: 385 },
    { x: 520, z: 368 },
    { x: 580, z: 384 },
    { x: 640, z: 400 },
    { x: 700, z: 412 },
    { x: 760, z: 424 },
    { x: 790, z: 432 },
  ],
} as const satisfies Record<string, readonly Point[]>;

/** Timeouts and tolerances (ms unless noted). */
export const WORLD_LIMITS = {
  /** The whole scenario. */
  budget: 900_000,
  /** Longest hop of the walk (m); the server's `max_target_distance_m` is 80. */
  hopM: 60,
  /** A waypoint counts as reached within this distance (m; partial paths stop earlier). */
  reachM: 2.5,
  /** `move_to` attempts per waypoint (partial paths and nudges included). */
  attemptsPerWaypoint: 8,
  /** Nudge rings (m) tried around a blocked waypoint. */
  nudgeRadiiM: [2, 4, 7, 11] as readonly number[],
  /** One `discovery_found` after reaching a stone. */
  discovery: 4_000,
  /** Out-of-combat wait before travelling (balance.regen.out_of_combat_s 8 s + slack). */
  outOfCombat: 9_500,
  /** Channel + landing: `channelS` + this slack. */
  channelSlack: 3_000,
  /** Arrival distance slack over the ring's max (m): position quantisation and the cell centre. */
  arrivalSlackM: 0.6,
  /** After the rejoin the character stands near the stone it arrived at (m). */
  rejoinNearM: 6,
} as const;

/** Letters for generated character names (letters only, balance.character.name). */
const NAME_LETTERS = 'abcdefghijklmnopqrstuvwxyz';

/** A fresh warden on the reserved `.test` domain ("Pout" + 8 letters). Password never printed. */
export function freshWorldPlayer(random: (n: number) => number = randomInt): E2ePlayer {
  let suffix = '';
  for (let i = 0; i < 8; i++) suffix += NAME_LETTERS[random(NAME_LETTERS.length)];
  return {
    label: 'W',
    email: `e2e-world-${randomBytes(6).toString('hex')}@ronnage.test`,
    characterName: `Pout${suffix}`,
    classId: 'class.warden',
  };
}

/** Where to stand at a stone: 2.5 m south of its centre (inside the use radius). */
export function standPoint(stone: Point): Point {
  return { x: stone.x, z: stone.z + 2.5 };
}

/** Splits every segment of `route` (from `from`) into hops of at most `maxHopM`. Pure. */
export function densifyRoute(from: Point, route: readonly Point[], maxHopM: number): Point[] {
  const out: Point[] = [];
  let prev = from;
  for (const next of route) {
    const length = distance(prev, next);
    const steps = Math.max(1, Math.ceil(length / maxHopM));
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      out.push({
        x: Math.round((prev.x + (next.x - prev.x) * t) * 100) / 100,
        z: Math.round((prev.z + (next.z - prev.z) * t) * 100) / 100,
      });
    }
    prev = next;
  }
  return out;
}

/** Candidate targets around a blocked point: rings of 8 directions, nearest first. Pure. */
export function nudges(point: Point, radiiM: readonly number[]): Point[] {
  const out: Point[] = [];
  const dirs = [
    [1, 0],
    [0, 1],
    [-1, 0],
    [0, -1],
    [0.7071, 0.7071],
    [-0.7071, 0.7071],
    [-0.7071, -0.7071],
    [0.7071, -0.7071],
  ] as const;
  for (const r of radiiM) {
    for (const [dx, dz] of dirs) {
      out.push({
        x: Math.round((point.x + dx * r) * 100) / 100,
        z: Math.round((point.z + dz * r) * 100) / 100,
      });
    }
  }
  return out;
}

export function inRect(
  p: Point,
  rect: { x: number; z: number; width: number; depth: number },
): boolean {
  return p.x >= rect.x && p.x < rect.x + rect.width && p.z >= rect.z && p.z < rect.z + rect.depth;
}

/**
 * Problem with a `discoveries` message against the exact expected stones (each once, sorted
 * ascending, nothing else), or null. Landmarks are free (the road may cross a hidden place).
 */
export function discoveriesProblem(
  message: DiscoveriesMessage | undefined,
  expected: readonly string[],
): string | null {
  if (!message) return 'no discoveries message';
  const want = [...expected].sort();
  const got = message.waystones;
  if (new Set(got).size !== got.length) return `duplicate waystones ${JSON.stringify(got)}`;
  const sorted = [...got].sort();
  if (JSON.stringify(sorted) !== JSON.stringify(got))
    return `waystones not sorted ${JSON.stringify(got)}`;
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    return `waystones ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`;
  }
  if (new Set(message.landmarks).size !== message.landmarks.length) {
    return `duplicate landmarks ${JSON.stringify(message.landmarks)}`;
  }
  return null;
}

/** Problem with a channel start for `to` (castMs = channel, remaining ≤ cast), or null. Pure. */
export function channelProblem(
  state: TravelStateMessage | undefined,
  to: string,
  channelS: number,
): string | null {
  if (!state) return 'no travel_state';
  if (state.to !== to) return `travel_state.to ${String(state.to)}, expected ${to}`;
  if (Math.abs(state.castMs - channelS * 1000) > 1)
    return `castMs ${state.castMs}, expected ${channelS * 1000}`;
  if (state.remainingMs > state.castMs || state.remainingMs <= 0) {
    return `remainingMs ${state.remainingMs} outside (0, ${state.castMs}]`;
  }
  return null;
}

/** Problem with an arrival at `stone` (within the landing ring + slack), or null. Pure. */
export function arrivalProblem(
  position: Point | undefined,
  stone: Point,
  ringMaxM: number,
  slackM: number,
): string | null {
  if (!position) return 'own player missing';
  const d = distance(position, stone);
  return d <= ringMaxM + slackM
    ? null
    : `landed ${d.toFixed(2)} m from the stone (ring max ${ringMaxM} m)`;
}
