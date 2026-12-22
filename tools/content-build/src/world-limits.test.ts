import { WORLD_LIMITS, ZoneSchema, type Zone } from '@ronnage/content-schema';
import { TRAVEL_LIMITS } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import { checkDiscoveryLimits, MAX_DISCOVERABLES_PER_ZONE } from './world-limits';
import type { YamlFile } from './yaml-file';

const source: YamlFile = { file: 'zones/test.yaml', data: null, lineOf: () => undefined };

function zoneWith(stones: number, landmarks: number): Zone {
  return ZoneSchema.parse({
    id: 'zone.test',
    name_key: 'zone.test.name',
    size: { width: 100, depth: 100 },
    spawn_point: { x: 10, z: 10 },
    spawns: [],
    npcs: [],
    areas: Array.from({ length: landmarks }, (_, i) => ({
      id: `spot_${i}`,
      name_key: `area.test.spot_${i}`,
      kind: 'landmark',
      rect: { x: 0, z: 0, width: 1, depth: 1 },
      discover: { xp: 1 },
    })),
    waystones: Array.from({ length: stones }, (_, i) => ({
      id: `stone_${i}`,
      name_key: `waystone.stone_${i}.name`,
      x: 1,
      z: 1,
      known_by_default: i === 0,
    })),
  });
}

describe('discovery limits (M6.2 review fix)', () => {
  it('keeps the content limits in step with the protocol wire limits', () => {
    expect(WORLD_LIMITS.maxDiscoverablesPerZone).toBe(TRAVEL_LIMITS.maxDiscoveries);
    expect(WORLD_LIMITS.maxRefIdLength).toBe(TRAVEL_LIMITS.maxWaystoneIdLength);
  });

  it('accepts a zone at the limit and reports waystones or discoverable areas above it', () => {
    const max = MAX_DISCOVERABLES_PER_ZONE;
    expect(checkDiscoveryLimits([{ value: zoneWith(max, max), source }])).toEqual([]);
    const issues = checkDiscoveryLimits([{ value: zoneWith(max + 1, max + 1), source }]);
    expect(issues.map((issue) => issue.path)).toEqual(['waystones', 'areas']);
    expect(issues[0]?.message).toContain(`${max + 1} waystones exceed`);
  });
});
