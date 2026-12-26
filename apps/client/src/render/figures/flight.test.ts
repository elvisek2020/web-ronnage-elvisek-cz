import { describe, expect, it } from 'vitest';
import { flightPose, goneAtS, planFlight, smokeAtS, type FlightRules } from './flight';

const RULES: FlightRules = {
  tear_s: 0.5,
  scarf_s: 0.4,
  run_s: 1.3,
  speed_mps: 6,
  smoke_s: 0.4,
  scarf_lies_s: 3.5,
  fade_s: 0.5,
};
/** It looks north (z falls), at its enemy. */
const AT = { x: 10, z: 10, heading: Math.PI };
const WHOLE_M = 6 * (1.3 - 0.15);
const turn = (heading: number) => Math.round(((heading - 2 * Math.PI) * 180) / Math.PI);

describe('the way of whoever runs off', () => {
  it('goes straight away from the enemy, also without a map', () => {
    for (const walkable of [null, () => true]) {
      const plan = planFlight(AT, RULES, walkable);
      expect(turn(plan.heading)).toBe(0);
      expect(plan.metres).toBeCloseTo(WHOLE_M);
    }
  });

  it('struck from behind it runs from whoever struck, not into his arms', () => {
    // It looks north, and he stands south of it.
    const plan = planFlight({ ...AT, enemy: { x: 10, z: 12 } }, RULES, null);
    expect(turn(plan.heading) % 360).toBe(-180);
    expect(plan.from).toBe(AT.heading);
    // Upon each other there is no direction: the way it looked counts.
    expect(turn(planFlight({ ...AT, enemy: { x: 10, z: 10 } }, RULES, null).heading)).toBe(0);
  });

  it('turns as little as it has to, to its own side first', () => {
    const wall = (_x: number, z: number) => z < 13;
    expect(turn(planFlight(AT, RULES, wall, 1).heading)).toBe(70);
    expect(turn(planFlight(AT, RULES, wall, -1).heading)).toBe(-70);
  });

  it('a tree a few metres off does not send it past the one who struck it', () => {
    // Free as far as five metres, and the whole way only at his side and behind him.
    const wood = (x: number, z: number) => z < 12 || Math.hypot(x - 10, z - 10) < 5;
    const plan = planFlight(AT, RULES, wood);
    expect(Math.abs(turn(plan.heading))).toBeLessThanOrEqual(35);
    expect(plan.metres).toBeGreaterThan(4);
  });

  it('shut in it runs as far as it can, never into a wall', () => {
    const pen = (x: number, z: number) => Math.abs(x - 10) < 1 && z > 9 && z < 14;
    const plan = planFlight(AT, RULES, pen);
    expect(turn(plan.heading)).toBe(0);
    expect(plan.metres).toBeGreaterThan(3);
    const { metres } = flightPose(plan, RULES, 9);
    expect(pen(10, 10 + metres)).toBe(true);
    expect(planFlight(AT, RULES, () => false).metres).toBe(0);
  });

  it('tears first, turns round, runs faster and faster and stops where the smoke is', () => {
    const plan = planFlight(AT, RULES, null);
    const pose = (s: number) => flightPose(plan, RULES, s);
    expect(pose(0)).toMatchObject({ metres: 0, heading: Math.PI });
    expect(pose(0.38).metres).toBe(0);
    expect(turn(pose(0.7).heading) % 360).toBe(0);
    expect(pose(0.6).metres).toBeLessThan(0.2);
    expect(pose(1.8).metres).toBeCloseTo(WHOLE_M);
    expect(pose(5).metres).toBeCloseTo(WHOLE_M);
    expect([smokeAtS(RULES), goneAtS(RULES)]).toEqual([expect.closeTo(1.4), 1.8]);
  });
});
