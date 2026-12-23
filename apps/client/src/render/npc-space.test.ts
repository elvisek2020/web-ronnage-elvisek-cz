import { describe, expect, it } from 'vitest';
import { PASSING_ROOM_M, roomBeside, TALK_ROOM_M } from './npc-space';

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
