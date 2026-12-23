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
