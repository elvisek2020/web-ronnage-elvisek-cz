import { describe, expect, it } from 'vitest';
import {
  SPREAD_HOP_M,
  SPREAD_MAX_ATTEMPTS,
  SPREAD_REACH_M,
  SPREAD_REGIONS,
  SPREAD_ROUTES,
  SpreadRoute,
  densify,
  spreadPicker,
  spreadRegionOf,
} from './world-routes';

/** Region rects of content/zones/greenhollow.yaml (M6.2.md §3.8). */
const REGION_RECTS: Record<string, [number, number, number, number]> = {
  glades: [272, 0, 560, 272],
  heath: [0, 272, 300, 450],
  lake: [300, 272, 700, 620],
  marsh: [0, 450, 340, 760],
  dusk_forest: [576, 0, 1024, 300],
  alder_wood: [0, 760, 340, 1024],
  highland: [700, 300, 1024, 640],
  barrow_vale: [340, 620, 640, 1024],
  ash_waste: [640, 640, 1024, 1024],
  harbor_vale: [326, 1024, 750, 1536], // M6.3
  salt_flats: [0, 1024, 326, 1536], // M6.4
  crow_cliffs: [750, 1024, 1024, 1536],
};

const SPAWN = { x: 60, z: 140 };

describe('spread routes', () => {
  it('assigns the twelve regions round-robin', () => {
    expect(SPREAD_REGIONS).toHaveLength(12);
    expect(spreadRegionOf(0)).toBe('glades');
    expect(spreadRegionOf(8)).toBe('ash_waste');
    expect(spreadRegionOf(9)).toBe('harbor_vale');
    expect(spreadRegionOf(10)).toBe('salt_flats');
    expect(spreadRegionOf(12)).toBe('glades');
    expect(new Set(Array.from({ length: 24 }, (_, i) => spreadRegionOf(i))).size).toBe(12);
  });

  it('ends every route inside its region, starts near the spawn, hops ≤ 60 m', () => {
    for (const region of SPREAD_REGIONS) {
      const route = SPREAD_ROUTES[region];
      const end = route[route.length - 1];
      const [x0, z0, x1, z1] = REGION_RECTS[region] as [number, number, number, number];
      expect(end && end.x >= x0 && end.x < x1 && end.z >= z0 && end.z < z1, region).toBe(true);
      const first = route[0];
      expect(first && Math.hypot(first.x - SPAWN.x, first.z - SPAWN.z)).toBeLessThan(80);
      const hops = densify(route);
      for (let i = 1; i < hops.length; i++) {
        const a = hops[i - 1] as { x: number; z: number };
        const b = hops[i] as { x: number; z: number };
        expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeLessThanOrEqual(SPREAD_HOP_M + 0.01);
      }
      for (const point of hops) {
        expect(point.x).toBeGreaterThanOrEqual(0);
        expect(point.z).toBeGreaterThanOrEqual(0);
        expect(point.x).toBeLessThanOrEqual(1024);
        expect(point.z).toBeLessThanOrEqual(1536);
      }
    }
  });

  it('walks waypoint by waypoint, retries, skips a stubborn one, then hands over to wandering', () => {
    const route = new SpreadRoute('glades', {
      ...SPREAD_ROUTES,
      glades: [
        { x: 10, z: 0 },
        { x: 50, z: 0 },
      ],
    });
    expect(route.next({ x: 0, z: 0 })).toEqual({ x: 10, z: 0 });
    // Reached the first waypoint: on to the second.
    expect(route.next({ x: 10 - SPREAD_REACH_M / 2, z: 0 })).toEqual({ x: 50, z: 0 });
    for (let i = 1; i < SPREAD_MAX_ATTEMPTS; i++)
      expect(route.next({ x: 20, z: 0 })).toEqual({ x: 50, z: 0 });
    expect(route.next({ x: 20, z: 0 })).toBeNull();
    expect(route.counters).toMatchObject({ reached: 1, skipped: 1, arrived: true });
    const pick = spreadPicker(route, () => ({ x: 7, z: 7 }));
    expect(pick({ x: 20, z: 0 })).toEqual({ x: 7, z: 7 });
  });

  it('resumes at the nearest waypoint after a respawn', () => {
    const route = new SpreadRoute('highland');
    const first = route.next(SPAWN);
    expect(first).not.toBeNull();
    route.restart();
    // Respawned at Rákosná: the route continues there, not at the town gate.
    const next = route.next({ x: 392, z: 404 });
    expect(next && Math.hypot(next.x - 392, next.z - 404)).toBeLessThan(SPREAD_HOP_M + 1);
    expect(route.counters.restarts).toBe(1);
  });
});
