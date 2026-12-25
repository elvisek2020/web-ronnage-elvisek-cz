import { describe, expect, it } from 'vitest';
import { PASSING_ROOM_M, roomBeside, roundTheWay, TALK_ROOM_M } from './npc-space';

const home = { x: 10, z: 20 };
const free = () => false;
const apart = (a: { x: number; z: number }, b: { x: number; z: number }) =>
  Math.hypot(a.x - b.x, a.z - b.z);

describe('people make room (M6.3)', () => {
  it('stay at home while there is room', () => {
    expect(roomBeside(home, 0, null, TALK_ROOM_M, free)).toBe(home);
    expect(roomBeside(home, 0, { x: 12, z: 20 }, TALK_ROOM_M, free)).toBe(home);
    expect(roomBeside(home, 0, { x: 11, z: 20 }, PASSING_ROOM_M, free)).toBe(home);
  });

  it('keep the distance of a conversation from wherever the player came', () => {
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4;
      const self = { x: 10 + Math.sin(a) * 0.4, z: 20 + Math.cos(a) * 0.4 };
      const at = roomBeside(home, 0, self, TALK_ROOM_M, free);
      expect(apart(at, self)).toBeCloseTo(TALK_ROOM_M, 5);
      expect(apart(at, home)).toBeLessThan(TALK_ROOM_M);
    }
  });

  it('step back from a player on the very same spot', () => {
    const at = roomBeside(home, 0, { ...home }, TALK_ROOM_M, free);
    expect(at.x).toBeCloseTo(10, 5);
    expect(at.z).toBeCloseTo(20 - TALK_ROOM_M, 5);
  });

  it('go sideways when a wall is behind them, and stay when there is no way out', () => {
    const self = { x: 10, z: 20.4 };
    const wall = (_x: number, z: number) => z < 19.6;
    const at = roomBeside(home, 0, self, TALK_ROOM_M, wall);
    expect(at.z).toBeGreaterThanOrEqual(19.6);
    expect(apart(at, self)).toBeCloseTo(TALK_ROOM_M, 5);
    expect(roomBeside(home, 0, self, TALK_ROOM_M, () => true)).toBe(home);
  });
});

describe('who walks goes round what is in the way (M6.5)', () => {
  const player = { x: 0, z: 0, room: PASSING_ROOM_M };
  /** Walks north to south past the player; the drawn places. */
  type Obstacles = Parameters<typeof roundTheWay>[2];
  type Blocked = Parameters<typeof roundTheWay>[3];
  const walkPast = (x: number, blocked: Blocked = free, obstacles: Obstacles = [player]) =>
    Array.from({ length: 81 }, (_, i) => {
      const at = { x, z: -4 + i * 0.1 };
      const step = roundTheWay(at, 0, obstacles, blocked);
      return { x: at.x + step.x, z: at.z + step.z };
    });

  it('in a soft bow, never through the player and never back', () => {
    for (const x of [0, 0.3, -0.3]) {
      const way = walkPast(x);
      for (const at of way) expect(apart(at, player)).toBeGreaterThan(0.55);
      expect(Math.min(...way.map((at) => apart(at, player)))).toBeCloseTo(PASSING_ROOM_M, 1);
      way.slice(1).forEach((at, i) => {
        expect(at.z).toBeGreaterThan(way[i]!.z);
        expect(Math.abs(at.x - way[i]!.x)).toBeLessThan(0.1);
      });
      expect(way[0]).toEqual({ x, z: -4 });
      expect(way.at(-1)!.x).toBe(x);
    }
  });

  it('on the side it is on already, else to the right', () => {
    // South is ahead, so the right hand is to the west.
    expect(walkPast(0)[40]!.x).toBeCloseTo(-PASSING_ROOM_M);
    expect(walkPast(0.3)[40]!.x).toBeCloseTo(PASSING_ROOM_M);
    expect(walkPast(-0.3)[40]!.x).toBeCloseTo(-PASSING_ROOM_M);
    expect(walkPast(2)[40]!.x).toBe(2);
  });

  it('on the other side of a wall, and straight on between two', () => {
    expect(walkPast(0, (x: number) => x < -0.5)[40]!.x).toBeCloseTo(PASSING_ROOM_M);
    expect(walkPast(0, (x: number) => Math.abs(x) > 0.5)[40]!.x).toBe(0);
  });

  it('past a long body beside it for its whole length', () => {
    const beast = { x: 0, z: 0, room: 0.75, halfM: 0.9 };
    const way = walkPast(0, free, [beast]);
    for (const { x, z } of way) if (Math.abs(z) <= 0.9) expect(Math.abs(x)).toBeCloseTo(0.75);
    // Two metres behind the walker it is in nobody's way.
    expect(walkPast(0, free, [{ ...beast, roundM: 1.1 }])[61]!.x).toBe(0);
  });
});
