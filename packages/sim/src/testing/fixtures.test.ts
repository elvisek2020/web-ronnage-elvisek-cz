import { parseContentBundle } from '@ronnage/content-schema';
import { describe, expect, it } from 'vitest';
import { createTestContent, createTestMap, createTestZone } from './index';

describe('createTestContent', () => {
  it('is a valid content bundle', () => {
    expect(() => parseContentBundle(createTestContent())).not.toThrow();
  });

  it('accepts a zone with a map built by createTestMap', () => {
    const map = createTestMap('map.test_tiny', ['....', '.##.', '....', '....']);
    const zone = createTestZone({ id: 'zone.test_tiny', spawn: { x: 0.25, z: 0.25 }, map });
    const bundle = parseContentBundle(
      createTestContent({ maps: { [map.id]: map }, zones: { [zone.id]: zone } }),
    );
    expect(bundle.zones[zone.id]?.map).toBe('map.test_tiny');
    expect(bundle.maps[map.id]?.nav).toEqual({
      cell_size_m: 0.5,
      cols: 4,
      rows: 4,
      blocked_runs: [5, 2, 9],
    });
  });

  it('rejects ragged createTestMap rows', () => {
    expect(() => createTestMap('map.test_bad', ['...', '..'])).toThrow(/equal length/);
  });
});
