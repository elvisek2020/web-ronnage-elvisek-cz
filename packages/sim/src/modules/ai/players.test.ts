/** The two searches of `ai.think` among all players give the answers of the plain ones they replaced. */
import type { Zone } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import { createRng, createWorld, type EntityId } from '../../core';
import { createTestZone } from '../../testing';
import { Player, Private } from '../presence';
import { distance } from './helpers';
import { awakeAround, type Candidate, nearestEnemy } from './players';

const ZONES: Record<string, Zone> = {
  'zone.a': createTestZone({
    id: 'zone.a',
    spawn: { x: 5, z: 5 },
    size: { width: 300, depth: 500 },
  }),
  'zone.b': createTestZone({
    id: 'zone.b',
    spawn: { x: 5, z: 5 },
    size: { width: 500, depth: 300 },
  }),
};
const CELL = 32;

describe('the players a creature looks for', () => {
  const rng = createRng(7);
  const zoneIds = ['zone.a', 'zone.b', 'zone.unknown'];
  // Beyond every edge too.
  const somewhere = () => ({
    zoneId: rng.pick(zoneIds),
    x: rng.float(-80, 600),
    z: rng.float(-80, 600),
  });
  const crowd = (n: number): Candidate[] =>
    Array.from({ length: n }, (_, i) => ({ entity: i + 1, ...somewhere() }));

  it('awake is who has one within the radius of cells, also beyond the edge of the zone', () => {
    const cell = (v: number) => Math.floor(v / CELL);
    let awake = 0;
    for (let round = 0; round < 60; round++) {
      const candidates = crowd(round % 12);
      const radius = round % 4;
      const isAwakeAt = awakeAround({ zones: ZONES }, candidates, CELL, radius);
      for (let i = 0; i < 100; i++) {
        const { zoneId, x, z } = somewhere();
        const expected = candidates.some(
          (c) =>
            c.zoneId === zoneId &&
            Math.max(Math.abs(cell(c.x) - cell(x)), Math.abs(cell(c.z) - cell(z))) <= radius,
        );
        expect(isAwakeAt(zoneId, x, z)).toBe(expected);
        if (expected) awake += 1;
      }
    }
    expect(awake).toBeGreaterThan(200);
  });

  it('the nearest one is the nearest one, the lower id of two as near', () => {
    const world = createWorld();
    for (const def of [Player, Private]) world.registerComponent(def);
    let found = 0;
    for (let round = 0; round < 2_000; round++) {
      const candidates = crowd(30);
      const { zoneId, x, z } = somewhere();
      const range = rng.float(0, 120);
      const expected = candidates
        .filter((c) => c.zoneId === zoneId && distance(x, z, c.x, c.z) <= range)
        .sort((a, b) => distance(x, z, a.x, a.z) - distance(x, z, b.x, b.z) || a.entity - b.entity);
      expect(nearestEnemy(world, 99, candidates, zoneId, x, z, range)).toBe(
        expected[0]?.entity ?? null,
      );
      if (expected.length > 0) found += 1;
    }
    expect(found).toBeGreaterThan(200);
    const twins: Candidate[] = [3, 4].map((entity: EntityId) => ({
      ...{ entity, zoneId: 'zone.a' },
      ...{ x: 10, z: 10 },
    }));
    // Exactly at the range counts.
    expect(nearestEnemy(world, 99, twins, 'zone.a', 10, 4, 6)).toBe(3);
    expect(nearestEnemy(world, 99, twins, 'zone.a', 10, 3.99, 6)).toBeNull();
  });
});
