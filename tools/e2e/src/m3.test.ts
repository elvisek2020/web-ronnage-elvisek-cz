import { describe, expect, it } from 'vitest';
import { M3_CONTENT, M3_POINTS, M3_ROUTES, M3_TIMEOUTS } from './m3';
import { distance, type Point } from './movement';

/** `balance.movement.max_target_distance_m`: a single move_to must stay below it. */
const MAX_TARGET_DISTANCE_M = 80;

function legs(start: Point, route: readonly Point[]): number[] {
  const out: number[] = [];
  let from = start;
  for (const point of route) {
    out.push(distance(from, point));
    from = point;
  }
  return out;
}

describe('M3 routes', () => {
  it('keep every leg below max_target_distance_m', () => {
    const cases: [Point, readonly Point[]][] = [
      [M3_POINTS.spawn, M3_ROUTES.spawnToMeadow],
      [M3_POINTS.spawn, M3_ROUTES.spawnToSlope],
      // The wolf may die anywhere in the 50 x 45 m meadow (x 165-215, z 40-85).
      [{ x: 215, z: 40 }, M3_ROUTES.meadowToSlope],
      [{ x: 165, z: 85 }, M3_ROUTES.meadowToSlope],
    ];
    for (const [start, route] of cases) {
      for (const leg of legs(start, route)) expect(leg).toBeLessThan(MAX_TARGET_DISTANCE_M);
    }
  });

  it('fits the 4 minute budget at walking speed with the fight and respawn waits', () => {
    const speed = 5; // balance.movement.player_speed_mps
    const walk =
      [...legs(M3_POINTS.spawn, M3_ROUTES.spawnToMeadow)].reduce((a, b) => a + b, 0) +
      [...legs(M3_POINTS.meadow, M3_ROUTES.meadowToSlope)].reduce((a, b) => a + b, 0) +
      [...legs(M3_POINTS.spawn, M3_ROUTES.spawnToSlope)].reduce((a, b) => a + b, 0);
    const expectedMs = (walk / speed) * 1000 + M3_TIMEOUTS.respawn + 3 * 10_000;
    expect(expectedMs).toBeLessThan(M3_TIMEOUTS.budget);
    expect(M3_TIMEOUTS.corpse).toBe((M3_CONTENT.corpseS + 2) * 1000);
  });
});
