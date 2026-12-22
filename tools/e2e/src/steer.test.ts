import type { SteerAckMessage } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import {
  STEER_ANGLES,
  STEER_CONTENT,
  STEER_LIMITS,
  STEER_POINTS,
  acksOfSeq,
  blockedAck,
  freeSteerProblem,
  freshSteerPlayer,
  isUnitExact,
  stepUnitsOf,
  walkSpeedProblem,
  wallSlideProblem,
} from './steer';

const u = (units: number) => units / 1024;

function ack(overrides: Partial<SteerAckMessage>): SteerAckMessage {
  return { seq: 1, steps: 1, tick: 10, x: 60, z: 140, active: true, ...overrides };
}

/** Acks of a walk west from x = 60: every 2 steps after the first, 512 units per step. */
function westAcks(count: number): SteerAckMessage[] {
  const acks: SteerAckMessage[] = [];
  for (let i = 0; i < count; i++) {
    const steps = 1 + 2 * i;
    acks.push(ack({ steps, tick: 10 + steps, x: u(60 * 1024 - 512 * steps) }));
  }
  return acks;
}

describe('steer scenario constants', () => {
  it('walks 512 and runs 922 units per 100 ms tick (5 m/s, x1.8; 717 at the old x1.4)', () => {
    expect(stepUnitsOf(5)).toBe(512);
    expect(stepUnitsOf(5 * 1.8)).toBe(922);
    expect(stepUnitsOf(5 * 1.4)).toBe(717);
    expect(stepUnitsOf(5, 50)).toBe(256);
  });

  it('uses the 16-bit heading convention (0 = +Z, 16384 = +X)', () => {
    expect(STEER_ANGLES.east).toBe(65_536 / 4);
    expect(STEER_ANGLES.west).toBe((65_536 * 3) / 4);
    expect(STEER_ANGLES.northWest).toBe((65_536 * 5) / 8);
  });

  it('reaches the wall in time and keeps the slide on the straight wall section', () => {
    expect(walkSpeedProblem(5)).toBeNull();
    // North-west slide at 5 m/s: 362/1024 m of z per step for at most the slide time.
    const maxSlide = (STEER_LIMITS.slide / STEER_CONTENT.tickMs + 5) * u(362);
    expect(STEER_POINTS.spawn.z - maxSlide).toBeGreaterThan(STEER_POINTS.wallZ.min);
    expect(maxSlide - 5 * u(362)).toBeGreaterThan(STEER_LIMITS.minSlideM);
  });

  it('refuses walking speeds the fixed points and timeouts do not fit', () => {
    expect(walkSpeedProblem(2)).toContain('to the wall');
    expect(walkSpeedProblem(12)).toContain('past the wall end');
    expect(walkSpeedProblem(0.25)).toContain('to the wall');
  });

  it('generates letters-only names within 3..16 on the .test domain', () => {
    const driver = freshSteerPlayer('driver', () => 2);
    expect(driver).toMatchObject({ label: 'S', characterName: 'Ridiccccccccc' });
    expect(driver.email).toMatch(/^e2e-steer-s-[0-9a-f]{12}@ronnage\.test$/);
    const observer = freshSteerPlayer('observer', () => 0);
    expect(observer).toMatchObject({ label: 'O', characterName: 'Divakaaaaaaaa' });
    expect(observer.characterName).toMatch(/^[A-Za-z]{3,16}$/);
  });
});

describe('ack helpers', () => {
  it('tells exact 1/1024 m positions', () => {
    expect(isUnitExact(u(61_441))).toBe(true);
    expect(isUnitExact(25)).toBe(true);
    expect(isUnitExact(25.001)).toBe(false);
  });

  it('filters the acks of one seq', () => {
    const acks = [ack({ seq: 1 }), ack({ seq: 2 }), ack({ seq: 1, steps: 3 })];
    expect(acksOfSeq(acks, 1).map((a) => a.steps)).toEqual([1, 3]);
  });

  it('accepts a free walk with exact steps', () => {
    expect(freeSteerProblem(westAcks(5), { x: -1, z: 0 }, 512)).toBeNull();
  });

  it('rejects wrong step lengths, directions, inexact positions and inactive acks', () => {
    const acks = westAcks(4);
    expect(freeSteerProblem(acks, { x: -1, z: 0 }, 717)).toMatch(/expected \(-1434, 0\)/);
    expect(freeSteerProblem(acks, { x: 1, z: 0 }, 512)).toMatch(/moved \(-1024, 0\)/);
    const inexact = acks.map((a, i) => (i === 2 ? { ...a, x: a.x + 0.0001 } : a));
    expect(freeSteerProblem(inexact, { x: -1, z: 0 }, 512)).toMatch(/not a multiple/);
    const ended = [...acks, ack({ steps: 9, active: false, ended: 'expired' })];
    expect(freeSteerProblem(ended, { x: -1, z: 0 }, 512)).toMatch(/inactive \(ended expired\)/);
    expect(freeSteerProblem(acks.slice(0, 1), { x: -1, z: 0 }, 512)).toMatch(/at least 2/);
    const stale = [acks[0]!, { ...acks[1]!, steps: acks[0]!.steps }];
    expect(freeSteerProblem(stale, { x: -1, z: 0 }, 512)).toMatch(/steps/);
  });

  it('finds the ack at which the character stopped advancing', () => {
    const moving = westAcks(3);
    expect(blockedAck(moving)).toBeUndefined();
    const last = moving.at(-1)!;
    const blocked = { ...last, steps: last.steps + 2, tick: last.tick + 2 };
    expect(blockedAck([...moving, blocked])).toBe(blocked);
    // The same ack twice (no new steps) is not a proof of a wall.
    expect(blockedAck([...moving, { ...last }])).toBeUndefined();
    expect(blockedAck([...moving, blocked, ack({ active: false, ended: 'released' })])).toBe(
      blocked,
    );
  });
});

describe('wallSlideProblem', () => {
  const wall: number = STEER_POINTS.wallX;
  /** Slide north-west along x = 25: z drops 362 units per step. */
  function slide(steps: number, x = wall): SteerAckMessage[] {
    const acks: SteerAckMessage[] = [];
    for (let s = 1; s <= steps; s += 2) {
      acks.push(ack({ seq: 7, steps: s, x, z: u(140 * 1024 - 362 * s) }));
    }
    return acks;
  }

  it('accepts a slide along the wall face', () => {
    expect(wallSlideProblem(slide(39), wall, 140, 3)).toBeNull();
  });

  it('rejects positions inside the wall, too far east, too short slides', () => {
    const inside = slide(39).map((a, i) => (i === 3 ? { ...a, x: wall - u(1) } : a));
    expect(wallSlideProblem(inside, wall, 140, 3)).toMatch(/inside the wall/);
    expect(wallSlideProblem(slide(39, wall + u(103)), wall, 140, 3)).toMatch(/east of the wall/);
    expect(wallSlideProblem(slide(5), wall, 140, 3)).toMatch(/slid 1\.77 m/);
    expect(wallSlideProblem(slide(1), wall, 140, 3)).toMatch(/at least 2/);
  });
});
