import type { Zone } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import { createTestContent, createTestSimulation, runTicks } from '../../testing';
import { isInsideZone, Position, spatialModule, zoneSpawnPosition } from './index';

const ZONE: Zone = {
  id: 'zone.test_meadow',
  name_key: 'zone.test_meadow.name',
  size: { width: 100, depth: 80 },
  spawn_point: { x: 50, z: 40 },
  spawns: [],
  npcs: [],
  areas: [],
};

describe('spatial.isInsideZone', () => {
  it('accepts points inside the rectangle and on its edges', () => {
    expect(isInsideZone(ZONE, 10, 20)).toBe(true);
    expect(isInsideZone(ZONE, 0, 0)).toBe(true);
    expect(isInsideZone(ZONE, 100, 80)).toBe(true);
    expect(isInsideZone(ZONE, 100, 0)).toBe(true);
    expect(isInsideZone(ZONE, 0, 80)).toBe(true);
  });

  it('rejects points outside the rectangle', () => {
    expect(isInsideZone(ZONE, -0.001, 10)).toBe(false);
    expect(isInsideZone(ZONE, 10, -1)).toBe(false);
    expect(isInsideZone(ZONE, 100.5, 10)).toBe(false);
    expect(isInsideZone(ZONE, 10, 80.001)).toBe(false);
  });

  it('rejects non-finite coordinates', () => {
    expect(isInsideZone(ZONE, Number.NaN, 10)).toBe(false);
    expect(isInsideZone(ZONE, 10, Number.NaN)).toBe(false);
    expect(isInsideZone(ZONE, Number.POSITIVE_INFINITY, 10)).toBe(false);
    expect(isInsideZone(ZONE, 10, Number.NEGATIVE_INFINITY)).toBe(false);
  });
});

describe('spatial.zoneSpawnPosition', () => {
  it('returns the spawn point facing heading 0', () => {
    expect(zoneSpawnPosition(ZONE)).toEqual({ x: 50, z: 40, heading: 0 });
  });

  it('returns a fresh object each call (callers may mutate their copy)', () => {
    const a = zoneSpawnPosition(ZONE);
    a.x = 1;
    expect(zoneSpawnPosition(ZONE)).toEqual({ x: 50, z: 40, heading: 0 });
  });
});

describe('spatial module', () => {
  it('given seed 42, registers Position and runs headless without events', () => {
    const sim = createTestSimulation({
      modules: [spatialModule],
      seed: 42,
      content: createTestContent({ zones: { [ZONE.id]: ZONE } }),
    });
    const entity = sim.world.createEntity();
    sim.world.add(entity, Position, { x: 1, z: 2, heading: 0 });
    const reports = runTicks(sim, 10);

    expect(sim.world.get(entity, Position)).toEqual({ x: 1, z: 2, heading: 0 });
    // Only the entity.created emitted before the first step; spatial itself emits nothing.
    expect(reports.flatMap((r) => r.events)).toEqual([
      { type: 'entity.created', payload: { entity } },
    ]);
  });
});
