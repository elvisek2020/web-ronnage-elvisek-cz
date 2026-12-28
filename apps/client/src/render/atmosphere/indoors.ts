/**
 * H1 (docs/modules/client-indoors.md): under a roof. A room is a floor of the map that says so (`map.floors[].room`), whatever house it belongs to:
 * nobody here knows a castle by name. Whoever draws the air, the lamps or the names asks this one place where the character is; the
 * atmosphere moves it with the picture (`followIndoors`), so the photo mode has it as well.
 */
import { createFloorField, type FloorField, type MapFloor } from '@ronnage/content-schema';

/** So long the air takes to change at a door (s). */
export const DOOR_S = 0.45;
/** So far one sees names through a door (m). */
export const DOOR_SIGHT_M = 6;

let field: FloorField | null = null;
let room: string | null = null;
let share = 0;
const here = { x: 0, z: 0 };

/** The rooms of the zone that is drawn; null = it has none. */
export function setRooms(floors: readonly MapFloor[] | null | undefined): void {
  field = floors?.some(({ room: name }) => name !== undefined) ? createFloorField(floors) : null;
  room = null;
  share = 0;
}

/** The room at a point, null under the sky. */
export const roomAt = (x: number, z: number): string | null => field?.roomAt(x, z) ?? null;

/** Once a picture: where the character stands. `now` = no door was walked through, the picture jumped. */
export function followIndoors(x: number, z: number, dtS: number, now = false): void {
  here.x = x;
  here.z = z;
  room = roomAt(x, z);
  const target = room === null ? 0 : 1;
  const step = dtS / DOOR_S;
  share = now ? target : share + Math.max(-step, Math.min(step, target - share));
}

/** The room the character is in, null under the sky. */
export const indoorRoom = (): string | null => room;
/** 0 = under the sky, 1 = in a room; in between for a moment at a door. */
export const indoorShare = (): number => share;

/** Whether the name of something at (x, z) is seen from where the character stands: not through a wall, only through a door close by. */
export function isNameSeen(x: number, z: number): boolean {
  if (field === null || field.roomAt(x, z) === room) return true;
  return Math.hypot(x - here.x, z - here.z) < DOOR_SIGHT_M;
}
