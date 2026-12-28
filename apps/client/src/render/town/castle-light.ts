/**
 * H1 (docs/modules/client-castle.md „Světlo v místnostech“): what fires and windows do to the walls, floors and things of the rooms, worked out once
 * for every corner of the geometry (`townInside` of the town material). It costs nothing in a picture, burns by day and is there on `low`,
 * which has no lamps at all. Figures get their light from the few real lamps of the atmosphere (`registerRoomLight`).
 */
import { CASTLE, CASTLE_ROOMS } from '@ronnage/shared';
import { BufferAttribute, type BufferGeometry } from 'three';
import type { KitWriter } from './kit-writer';

export type CastleRoomId = (typeof CASTLE_ROOMS)[number]['id'];

/** Metres round the middle of the court, height over it. */
export interface RoomLamp {
  readonly room: CastleRoomId;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** 1 = a torch on the wall, 2.5 = a great hearth. */
  readonly power: number;
}

/** A window as the room sees it: its middle, the way into the room and its area (m²). */
export interface RoomWindow extends Omit<RoomLamp, 'power'> {
  readonly nx: number;
  readonly nz: number;
  readonly area: number;
}

/** From here on a lamp fades with the square of the distance (m). */
const NEAR_M = 1.5;
/** Light that comes back from the other walls of the room. */
const BOUNCE = 0.24;
/** A room reaches this high over its floor (m). */
const HIGH_M = 9.6;
/** Brightest values the attribute can hold; the shader takes them back (`FRAGMENT_ROOM` in ./town-material). */
const FULL_FIRE = 1.75;
const FULL_DAY = 1;

/** The room a face looks into. */
function roomOf(x: number, y: number, z: number): (typeof CASTLE_ROOMS)[number] | undefined {
  return CASTLE_ROOMS.find((room) => {
    const [rx, rz] = [CASTLE.x + x, CASTLE.z + z];
    if (rx <= room.x0 || rx >= room.x1 || rz <= room.z0 || rz >= room.z1) return false;
    return y > room.y - 0.35 && y < room.y + HIGH_M;
  });
}

/** `townInside`: (fire, daylight) of every vertex, square roots in a byte each. */
export function bakeRoomLight(
  writer: Pick<KitWriter, 'position' | 'normal'>,
  lamps: readonly RoomLamp[],
  windows: readonly RoomWindow[],
): Uint8Array {
  const { position, normal } = writer;
  const count = position.length / 3;
  const out = new Uint8Array(count * 2);
  const byte = (value: number, full: number) =>
    Math.round(Math.sqrt(Math.min(Math.max(value, 0) / full, 1)) * 255);
  for (let i = 0; i < count; i++) {
    const [nx, ny, nz] = [normal[3 * i]!, normal[3 * i + 1]!, normal[3 * i + 2]!];
    const x = position[3 * i]! - CASTLE.x + nx * 0.12;
    const y = position[3 * i + 1]! - CASTLE.court + ny * 0.12;
    const z = position[3 * i + 2]! - CASTLE.z + nz * 0.12;
    const room = roomOf(x, y, z);
    if (!room) continue;
    let fire = 0.05;
    for (const lamp of lamps) {
      if (lamp.room !== room.id) continue;
      const [dx, dy, dz] = [lamp.x - x, lamp.y - y, lamp.z - z];
      const d = Math.hypot(dx, dy, dz) || 0.01;
      const facing = Math.max((nx * dx + ny * dy + nz * dz) / d, 0) * (1 - BOUNCE) + BOUNCE;
      fire += (lamp.power * facing) / (1 + (d / NEAR_M) ** 2);
    }
    let day = 0.05;
    for (const window of windows) {
      if (window.room !== room.id) continue;
      const [dx, dy, dz] = [window.x - x, window.y - y, window.z - z];
      const d = Math.hypot(dx, dy, dz) || 0.01;
      const from = Math.max(-(window.nx * dx + window.nz * dz) / d, 0);
      const facing = Math.max((nx * dx + ny * dy + nz * dz) / d, 0) * (1 - BOUNCE) + BOUNCE;
      day += (window.area * facing * (0.15 + from)) / (Math.PI * d * d + window.area);
    }
    out[2 * i] = Math.max(byte(fire, FULL_FIRE), 2);
    out[2 * i + 1] = byte(day, FULL_DAY);
  }
  return out;
}

export function addRoomLight(geometry: BufferGeometry, light: Uint8Array): void {
  geometry.setAttribute('townInside', new BufferAttribute(light, 2, true));
}
