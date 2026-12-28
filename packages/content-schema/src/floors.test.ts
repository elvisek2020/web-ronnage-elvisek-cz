import { describe, expect, it } from 'vitest';
import { createFloorField, floorHeight, MapFloorSchema, type MapFloor } from './floors';

const STAIRS: MapFloor = { x: 6, z: 20, width: 10, depth: 2, y: 0, ramp: { axis: 'x', to: 5 } };
const LANDING: MapFloor = { x: 15.5, z: 20, width: 3, depth: 3, y: 5 };
const TOWER: MapFloor = { x: 30, z: 4, width: 2, depth: 8, y: 13, ramp: { axis: 'z', to: 9 } };
const HALL: MapFloor = { x: -4, z: 0, width: 8, depth: 6, y: 0.4, room: 'hall' };

describe('map.floors (H1)', () => {
  it('takes a flat floor, a ramp and a room, and no other key', () => {
    for (const floor of [STAIRS, LANDING, TOWER, HALL])
      expect(MapFloorSchema.parse(floor)).toEqual(floor);
    expect(MapFloorSchema.safeParse({ ...HALL, room: 'Síň' }).success).toBe(false);
    expect(MapFloorSchema.safeParse({ ...HALL, width: 0 }).success).toBe(false);
    expect(MapFloorSchema.safeParse({ ...HALL, name: 'hall' }).success).toBe(false);
  });

  it('rises evenly along either axis, down as well as up', () => {
    expect(floorHeight(STAIRS, 6, 21)).toBe(0);
    expect(floorHeight(STAIRS, 11, 21)).toBe(2.5);
    expect(floorHeight(TOWER, 31, 4)).toBe(13);
    expect(floorHeight(TOWER, 31, 10)).toBe(10);
  });

  it('answers the highest floor, null beside them, on every side of the squares it sorts them in', () => {
    const field = createFloorField([STAIRS, LANDING, TOWER, HALL]);
    expect(field.at(15.8, 21)).toBe(5);
    expect(field.at(15, 21)).toBeCloseTo(4.5);
    expect(field.at(18.5, 23)).toBe(5);
    expect(field.at(18.6, 23)).toBeNull();
    expect(field.at(31, 12)).toBe(9);
    expect(field.at(-3.9, 5)).toBe(0.4);
    expect([field.roomAt(1, 1), field.roomAt(11, 21), field.roomAt(200, 200)]).toEqual([
      ...['hall', null, null],
    ]);
    expect(createFloorField(undefined).at(1, 1)).toBeNull();
  });

  it('carries whole cells, so nobody falls through at a wall: the middle of a cell decides for all of it', () => {
    // The top of a tower as drawn, 21.4 … 29.4 by 0.4 … 7.9: cells 21.5 … 29.5 and 0.5 … 8.
    const top: MapFloor = { x: 21.5, z: 0.4, width: 7.9, depth: 7.5, y: 13 };
    const field = createFloorField([top]);
    expect(field.at(29.499, 7.999)).toBe(13);
    expect(field.at(29.52, 8.02)).toBe(13); // drawn 2 cm beside it
    expect(field.at(29.6, 4)).toBeNull();
    // A cell that is hardly touched belongs to somebody else.
    const sliver: MapFloor = { x: 0.1, z: 0, width: 1.1, depth: 1, y: 5 };
    expect(createFloorField([sliver]).at(1.1, 0.5)).toBeNull();
    expect(createFloorField([sliver]).at(0.01, 0.5)).toBe(5);
    // Stairs go on as steep as they are.
    const stairs: MapFloor = { ...STAIRS, x: 6.2, width: 9.6 };
    expect(createFloorField([stairs]).at(6, 21)).toBeCloseTo(-0.104);
  });
});
