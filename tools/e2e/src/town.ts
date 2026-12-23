/**
 * M6.3 E2E scenario `town` (docs/milestones/M6.3.md §11): the constants and pure helpers of
 * `town-scenario.ts`. The numbers mirror content/ and tools/map-gen/src/south-town.ts (town.test.ts
 * compares them).
 */
import { randomBytes, randomInt } from 'node:crypto';
import type { SteerAckMessage } from '@ronnage/protocol';
import type { E2ePlayer } from './config';
import type { Point } from './movement';

/** Content the scenario relies on (checked against the YAML by town.test.ts). */
export const TOWN_CONTENT = {
  matej: { id: 'npc.reeve_matej', x: 63, z: 132 },
  ctirad: { id: 'npc.mayor_ctirad', x: 505, z: 1291.5 },
  judita: { id: 'npc.priestess_judita', x: 470, z: 1287 },
  matous: { id: 'npc.innkeeper_matous', shop: 'shop.port_inn', x: 541, z: 1298.5 },
  krystof: { id: 'npc.smith_krystof', shop: 'shop.port_weapons', x: 499.5, z: 1318.5 },
  /** Food costs the same everywhere; the weapons of the port are a tenth dearer. */
  bread: { id: 'item.road_bread', price: 22, factor: 1 },
  weapon: { id: 'item.guild_mace', price: 480, factor: 1.1 },
  currency: 'currency.gold',
  letter: { id: 'quest.letter_to_port', level: 4, xp: 420, gold: 15, bread: 3 },
  lanterns: {
    id: 'quest.lanterns_for_lost',
    level: 6,
    object: 'sea_lantern',
    uses: 4,
    points: [
      { x: 466, z: 1398 },
      { x: 500, z: 1393 },
      { x: 546, z: 1393 },
      { x: 444, z: 1393 },
    ],
  },
} as const;

/**
 * The walk of step 2, one click per leg: square → Kryštof's corner → Přístavní → end of the middle pier →
 * quay → back up to the square → Říční brána → bridge → Zářečí → lighthouse.
 */
export const TOWN_WALK: readonly (Point & { name: string })[] = [
  { name: 'the square', x: 520, z: 1314 },
  { name: 'in front of the smithy', x: 502.5, z: 1318.5 },
  { name: 'Přístavní', x: 520, z: 1360 },
  { name: 'the end of the middle pier', x: 516, z: 1438 },
  { name: 'the quay', x: 520, z: 1393 },
  { name: 'Říční brána', x: 616, z: 1308 },
  { name: 'the bridge', x: 638, z: 1308 },
  { name: 'Zářečí', x: 670, z: 1307 },
  { name: 'the lighthouse', x: 706, z: 1416 },
];

/** Step 4: along the inside of the northern wall (its foot ends at z 1233), heading north-west. */
export const TOWN_WALL = {
  start: { x: 500, z: 1236.25 },
  faceZ: 1233,
  /** 225°: −x and −z. */
  angle: 40_960,
} as const;

/** Limits (ms unless noted). */
export const TOWN_LIMITS = {
  gold: 700,
  /** The other client sees a standing character this near to where it is (m). */
  sameSpotM: 0.05,
  /** Steering against the wall, and the way slid along it at least (m). */
  slide: 2_000,
  minSlideM: 3,
} as const;

/** Fresh wardens on the reserved `.test` domain ("Pristav" + 7 letters). */
export function freshTownPlayer(
  label: string,
  random: (n: number) => number = randomInt,
): E2ePlayer {
  const letters = 'abcdefghijklmnopqrstuvwxyz';
  let suffix = '';
  for (let i = 0; i < 7; i++) suffix += letters[random(letters.length)];
  return {
    label,
    email: `e2e-town-${randomBytes(6).toString('hex')}@ronnage.test`,
    characterName: `Pristav${suffix}`,
    classId: 'class.warden',
  };
}

/** Price of a shop: `ceil`ed like the server (`ceil(price × factor)`). */
export const priceAt = ({ price, factor }: { price: number; factor: number }): number =>
  Math.ceil(price * factor - 1e-9);

/** Problem with a slide along the inside of the northern wall, or null. Pure. */
export function townSlideProblem(acks: readonly SteerAckMessage[]): string | null {
  const moved = acks.filter((ack) => ack.active);
  if (moved.length < 5) return `only ${moved.length} active acks`;
  const inside = moved.find((ack) => ack.z < TOWN_WALL.faceZ);
  if (inside) return `stands in the wall at (${inside.x}, ${inside.z})`;
  const last = moved.at(-1)!;
  if (last.z > TOWN_WALL.faceZ + 0.1) return `never reached the wall (z ${last.z})`;
  const slid = moved[0]!.x - last.x;
  return slid >= TOWN_LIMITS.minSlideM ? null : `slid only ${slid.toFixed(2)} m along the wall`;
}
