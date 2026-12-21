import { decodeBlockedRuns, parseContentBundle, ZoneMapSchema } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import {
  OPEN_ZONE,
  testBalance,
  testContent,
  WALLED_MAP,
  WALLED_ZONE,
  zoneContent,
} from './fixtures';

describe('server test fixtures', () => {
  it('are valid content bundles', () => {
    expect(() => parseContentBundle(testContent())).not.toThrow();
    expect(() => parseContentBundle(zoneContent(OPEN_ZONE))).not.toThrow();
    expect(() =>
      parseContentBundle(
        zoneContent(WALLED_ZONE, {
          maps: [WALLED_MAP],
          balance: testBalance({ player_speed_mps: 9 }),
        }),
      ),
    ).not.toThrow();
  });

  it('compile the walled test map with exactly the house blocked', () => {
    const map = ZoneMapSchema.parse(WALLED_MAP);
    expect([map.width_m, map.depth_m]).toEqual([WALLED_ZONE.size.width, WALLED_ZONE.size.depth]);
    const { cols, rows, blocked_runs } = map.nav;
    const cells = decodeBlockedRuns(blocked_runs, cols * rows);
    const blockedAt = (x: number, z: number) =>
      cells[Math.floor(z / 0.5) * cols + Math.floor(x / 0.5)];
    expect(cells.reduce((sum, c) => sum + c, 0)).toBe(20 * 20);
    expect(blockedAt(65, 25)).toBe(1);
    expect(blockedAt(60.1, 20.1)).toBe(1);
    expect(blockedAt(59.9, 25)).toBe(0);
    expect(blockedAt(WALLED_ZONE.spawn_point.x, WALLED_ZONE.spawn_point.z)).toBe(0);
  });
});
