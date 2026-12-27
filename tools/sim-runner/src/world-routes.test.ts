/**
 * M6.3: every waypoint of the road graph stands on reachable ground of the real map, so the `world`
 * scenario really walks these roads (a wrong point would only be snapped or dropped there).
 */
import { resolve } from 'node:path';
import { checkContent } from '@ronnage/content-build';
import { beforeAll, describe, expect, it } from 'vitest';
import { cellIndexAt, reachableFrom, scenarioGrid, type ScenarioGrid } from './nav';
import { GREENHOLLOW_ROUTES } from './world-routes';

const ZONE_ID = 'zone.greenhollow';
/** The scenario moves hop by hop; the server refuses a target farther than 80 m. */
const MAX_HOP_M = 100;

let grid: ScenarioGrid;
let reached: Uint8Array;
beforeAll(async () => {
  const result = await checkContent(resolve(import.meta.dirname, '../../../content'));
  if (!result.ok) throw new Error(`content invalid: ${JSON.stringify(result.issues.slice(0, 5))}`);
  const zone = result.bundle.zones[ZONE_ID];
  if (!zone) throw new Error(ZONE_ID);
  grid = scenarioGrid(result.bundle, ZONE_ID);
  reached = reachableFrom(grid, zone.spawn_point.x, zone.spawn_point.z);
});

describe('road graph of zone.greenhollow', () => {
  it('leads to the places M4.17 opened: crater floor, islet, ledge and alder wood', () => {
    const opened = ['cauldron_path', 'stag_ford', 'eagle_path', 'alder_wood'];
    for (const id of opened) {
      const route = GREENHOLLOW_ROUTES.find((entry) => entry.id === id);
      expect(route?.points.length, id).toBeGreaterThan(3);
      for (const { x, z } of route?.points ?? [])
        expect(reached[cellIndexAt(grid, x, z)], `${id} (${x}, ${z})`).toBe(1);
    }
  });

  it('has only reachable waypoints on the coast (M6.3, M6.4)', () => {
    const coast = GREENHOLLOW_ROUTES.filter((route) =>
      route.points.some((point) => point.z > 1024),
    );
    expect(coast.map(({ id }) => id)).toEqual([
      'harbor_road',
      'beacon_path',
      'salt_road',
      'cliff_road',
      'alder_gap_road',
      'wreck_path',
      'cinder_gap_road',
      'raven_path',
      'ridge_path',
      'mill_lane',
      // P1: on the shoals, by feet only.
      'tide_in',
      'tide_chain',
      'tide_east',
      'tide_west',
    ]);
    for (const { id, points } of coast) {
      points.forEach((point, i) => {
        const where = `${id} (${point.x}, ${point.z})`;
        expect(reached[cellIndexAt(grid, point.x, point.z)], where).toBe(1);
        const before = points[i - 1];
        if (before) {
          expect(Math.hypot(point.x - before.x, point.z - before.z), where).toBeLessThan(MAX_HOP_M);
        }
      });
    }
  });
});
