/**
 * M6.3 (docs/modules/client-npc.md): people have no collision, so the own character can walk right into
 * one. The drawn person makes room instead: a step out of the way, and in a conversation the distance of
 * two who talk. Only the picture; the place in the content, the ranges and the server do not change. Pure.
 */
import type { GroundPoint } from '../npc/contracts';

/** Nobody stands closer than this to a person who only passes (m, chest to chest). */
export const PASSING_ROOM_M = 0.75;
/** Two who talk stand at least this far apart (m). */
export const TALK_ROOM_M = 1.45;
/** Directions to step in, off the straight way back (radians): straight, then ever more sideways. */
const TURNS = [0, 0.6, -0.6, 1.2, -1.2, 1.8, -1.8] as const;

/**
 * The point where a person of `home` is drawn while the player stands at `self`: at home with enough room,
 * else `room` metres from the player, away from it, on the first free spot. No free one = home. `heading` =
 * which way the person looks at home (the way back when both are on one spot).
 */
export function roomBeside(
  home: GroundPoint,
  heading: number,
  self: GroundPoint | null,
  room: number,
  blocked: (x: number, z: number) => boolean,
): GroundPoint {
  if (!self) return home;
  const dx = home.x - self.x;
  const dz = home.z - self.z;
  const distance = Math.hypot(dx, dz);
  if (distance >= room) return home;
  const back = distance > 0.05 ? Math.atan2(dx, dz) : heading + Math.PI;
  for (const turn of TURNS) {
    const x = self.x + Math.sin(back + turn) * room;
    const z = self.z + Math.cos(back + turn) * room;
    if (!blocked(x, z) && !blocked((x + home.x) / 2, (z + home.z) / 2)) return { x, z };
  }
  return home;
}

/** Something on the road that somebody who walks goes round. */
export interface InTheWay extends GroundPoint {
  /** Room beside it (m). */
  readonly room: number;
  /** Half of its length along the road (m); 0 = somebody who stands. */
  readonly halfM?: number;
  /** The bow begins and ends so far before and behind it (m), at most `ROUND_M`. */
  readonly roundM?: number;
}

export const ROUND_M = 1.6;

/**
 * M6.5: the step to the side of somebody who walks from `home` towards `heading` past what is in the way: a soft bow, on the side
 * it is on already, else to the right. When that side is blocked it takes the other one; between two walls it goes straight on
 * (nobody has a collision). Pure; the result is what to add to `home`.
 */
export function roundTheWay(
  home: GroundPoint,
  heading: number,
  obstacles: readonly InTheWay[],
  blocked: (x: number, z: number) => boolean,
): GroundPoint {
  const [dirX, dirZ] = [Math.sin(heading), Math.cos(heading)];
  let widest = 0;
  // The two ways round: to the right and to the left.
  let ways: readonly number[] = [];
  for (const { x, z, room, halfM = 0, roundM = ROUND_M } of obstacles) {
    const dx = home.x - x;
    const dz = home.z - z;
    const along = Math.abs(dx * dirX + dz * dirZ) - halfM;
    // The right hand of somebody who looks towards +z is −x.
    const right = -dx * dirZ + dz * dirX;
    const near = Math.min(1, Math.max(0, 1 - along / Math.min(ROUND_M, roundM)));
    const wanted = room * near * near * (3 - 2 * near);
    if (wanted - Math.abs(right) <= widest) continue;
    widest = wanted - Math.abs(right);
    ways = right >= -0.05 ? [wanted - right, -wanted - right] : [-wanted - right, wanted - right];
  }
  for (const right of ways) {
    const step = { x: -dirZ * right, z: dirX * right };
    if (!blocked(home.x + step.x, home.z + step.z)) return step;
  }
  return { x: 0, z: 0 };
}
