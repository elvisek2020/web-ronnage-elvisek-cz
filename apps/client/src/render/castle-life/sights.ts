/**
 * H1 (docs/modules/client-castle-life.md „Nálezy“): nine embrasures of the battlements, each aimed at one stone of the watch. Where one is follows from the way to its
 * stone: from the middle of the court straight on, where that line leaves the walls. All stones but that of the garrison lie in the west, and so do the embrasures. Pure.
 */
import { CASTLE } from '@ronnage/shared';

/** The stones of the inland watch in the order of the story (docs/world/greenhollow-world.md §10.1), with their signs (`RUNE_SIGNS`). */
export const WATCH_STONES = [
  'lipovec',
  'paseky',
  'navrsi',
  'rakosna',
  'blata',
  'hvozd',
  'sedlo',
  'mohyly',
  'hlaska',
] as const;

export interface Stone {
  readonly id: string;
  readonly nameKey: string;
  readonly x: number;
  readonly z: number;
}

export interface Sight extends Stone {
  /** Number of its sign. */
  readonly sign: number;
  /** Foot of the embrasure at the inner side of the parapet (world metres) and where the character stands before it. */
  readonly at: { readonly x: number; readonly z: number };
  readonly before: { readonly x: number; readonly z: number };
  /** Its front looks back to the way on the walls (radians about +y, 0 = south). */
  readonly yaw: number;
  /** As the raven flies (m). */
  readonly metres: number;
}

/** Inner side of the parapet from the middle line of a wall, and of a bastion (m). */
const PARAPET_M = 1.86;
const BASTION_PARAPET_M = 3.84;
/** A bastion begins so far before the corner (m). */
const BASTION_HALF_M = 3.4;
const BEFORE_M = 1.2;
/** Two never stand closer together than this (m). */
const APART_M = 2.6;

/** Null = there is no way out of the castle in that direction (the stone lies in the middle). */
function sightOf(stone: Stone, sign: number): Sight | null {
  const { halfX, halfZ } = CASTLE;
  const [dx, dz] = [stone.x - CASTLE.x, stone.z - CASTLE.z];
  if (dx === 0 && dz === 0) return null;
  const alongX = Math.abs(dx) / halfX > Math.abs(dz) / halfZ;
  const share = alongX ? halfX / Math.abs(dx) : halfZ / Math.abs(dz);
  const [x, z] = [dx * share, dz * share];
  const [side, along, reach] = alongX ? [Math.sign(dx), z, halfZ] : [Math.sign(dz), x, halfX];
  const onBastion = Math.abs(along) > reach - BASTION_HALF_M;
  const out = (alongX ? halfX : halfZ) + (onBastion ? BASTION_PARAPET_M : PARAPET_M);
  const place = (off: number) =>
    alongX
      ? { x: CASTLE.x + side * (out - off), z: CASTLE.z + along }
      : { x: CASTLE.x + along, z: CASTLE.z + side * (out - off) };
  const yaw = alongX ? -side * (Math.PI / 2) : side > 0 ? Math.PI : 0;
  return { ...stone, sign, at: place(0), before: place(BEFORE_M), yaw, metres: Math.hypot(dx, dz) };
}

/** The embrasures for the stones of a zone; a stone the zone does not have has none. */
export function sightsOf(stones: readonly Stone[]): Sight[] {
  const sights: Sight[] = [];
  WATCH_STONES.forEach((id, sign) => {
    const stone = stones.find((one) => one.id === id);
    const sight = stone && sightOf(stone, sign);
    if (sight) sights.push(sight);
  });
  return sights;
}
export const sightsApart = (sights: readonly Sight[]): boolean =>
  sights.every((a, i) =>
    sights.slice(i + 1).every((b) => Math.hypot(a.at.x - b.at.x, a.at.z - b.at.z) >= APART_M),
  );
