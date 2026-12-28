import type { PointLight, Points } from 'three';
import { afterEach, describe, expect, it } from 'vitest';
import {
  DOOR_S,
  DOOR_SIGHT_M,
  followIndoors,
  indoorRoom,
  indoorShare,
  isNameSeen,
  setRooms,
} from './indoors';
import {
  clearNightLightsForTests,
  createNightLightPool,
  registerNightLight,
  registerRoomLight,
} from './night-lights';

/** Two rooms side by side, x 0–10 and 10–20, and a battlement without a roof. */
const FLOORS = [
  { x: 0, z: 0, width: 10, depth: 10, y: 1, room: 'hall' },
  { x: 10, z: 0, width: 10, depth: 10, y: 1, room: 'kitchen' },
  { x: 0, z: 30, width: 20, depth: 3, y: 6 },
];

afterEach(() => {
  setRooms(null);
  clearNightLightsForTests();
});

describe('under a roof (H1)', () => {
  it('is only where a floor belongs to a room; the air changes softly at the door, at once after a jump', () => {
    setRooms(FLOORS);
    followIndoors(5, 31, 1);
    expect(indoorRoom()).toBeNull();
    followIndoors(5, 5, DOOR_S / 4);
    expect(indoorRoom()).toBe('hall');
    expect(indoorShare()).toBeCloseTo(0.25);
    followIndoors(15, 5, DOOR_S);
    expect([indoorRoom(), indoorShare()]).toEqual(['kitchen', 1]);
    followIndoors(200, 200, 0, true);
    expect([indoorRoom(), indoorShare()]).toEqual([null, 0]);
  });

  it('a name does not show through a wall, only through a door close by', () => {
    setRooms(FLOORS);
    followIndoors(1, 5, 0, true);
    expect(isNameSeen(9, 5), 'in the same room').toBe(true);
    expect(isNameSeen(11, 5), 'next door').toBe(false);
    expect(isNameSeen(1, 5 + DOOR_SIGHT_M + 5), 'in the court').toBe(false);
    followIndoors(1, 14, 0, true);
    expect(isNameSeen(1, 9), 'from the court through the door').toBe(true);
    expect(isNameSeen(9, 1), 'from the court through the roof').toBe(false);
    expect(isNameSeen(5, 31), 'two under the sky').toBe(true);
  });

  it('without rooms nothing changes for anybody', () => {
    setRooms([FLOORS[2]!]);
    followIndoors(5, 31, 0, true);
    expect(indoorShare()).toBe(0);
    expect(isNameSeen(500, 500)).toBe(true);
  });
});

describe('lamps of a room', () => {
  const lit = (pool: ReturnType<typeof createNightLightPool>) =>
    pool.group.children.flatMap((child) =>
      'intensity' in child && (child.intensity as number) > 0 ? [child.position.x] : [],
    );

  it('burn by day for whoever is inside, and those of the street rest meanwhile', () => {
    registerNightLight(1, 3, 0, '#ffaa55', 8);
    const remove = registerRoomLight(2, 3, 0, '#ffaa55', 8);
    const pool = createNightLightPool();
    pool.setPoolSize(2);
    pool.update(0, 0, 0, 1, 1, 0);
    expect(lit(pool), 'a day outside').toEqual([]);
    pool.update(1, 0, 0, 1, 1, 0);
    expect(lit(pool), 'a night outside').toEqual([1]);
    pool.update(0, 0, 0, 1, 1, 1);
    expect(lit(pool), 'a day inside').toEqual([2]);
    pool.update(1, 0, 0, 1, 1, 1);
    expect(lit(pool), 'a night inside').toEqual([2]);
    remove();
    pool.update(1, 0, 0, 1, 1, 1);
    expect(lit(pool)).toEqual([]);
  });
});

describe('a lantern on a wall that gives way before the camera', () => {
  it('keeps its light and loses its glow, until the wall is back', () => {
    let gone = false;
    registerNightLight(1, 3, 0, '#ffffff', 8, () => gone);
    registerNightLight(9, 3, 0, '#ffffff', 8);
    const pool = createNightLightPool();
    pool.setPoolSize(1);
    const glow = pool.group.children.find(({ name }) => name === 'night-lights:glow') as Points;
    const seen = () => {
      pool.update(1, 0, 0, 1, 1);
      const color = glow.geometry.getAttribute('color');
      return [color.getX(0) > 0, color.getX(1) > 0];
    };
    expect(seen()).toEqual([true, true]);
    gone = true;
    expect(seen()).toEqual([false, true]);
    const light = pool.group.children.find((child) => 'intensity' in child) as PointLight;
    expect([light.position.x, light.intensity > 0]).toEqual([1, true]);
    gone = false;
    expect(seen()).toEqual([true, true]);
  });
});
