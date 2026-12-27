import { describe, expect, it } from 'vitest';
import type { ZoneLamps } from '@ronnage/content-schema';
import { shoalGuideOf } from './shoal-guide-build';

const pair = { id: 'pair', points: [{ x: 1, z: 2 }] } as unknown as ZoneLamps;

describe('the guide of the inhabited shoals (P3)', () => {
  it('keeps lamps and whoever comes with the tide, nothing of the other zones', () => {
    const guide = shoalGuideOf({
      zones: {
        'zone.meadow': { spawns: [{ mob: 'mob.wolf', center: { x: 5, z: 5 } }] },
        'zone.shoals': {
          lamps: [pair],
          spawns: [
            { mob: 'mob.crab', center: { x: 3, z: 3 } },
            { mob: 'mob.landlord', center: { x: 9, z: 8 }, phase: { from: 'flood', to: 'ebb' } },
            { mob: 'mob.nowhere', phase: { from: 'flood', to: 'ebb' } },
          ],
        },
      },
    });
    expect(Object.keys(guide)).toEqual(['zone.shoals']);
    expect(guide['zone.shoals']!.lamps).toEqual([pair]);
    expect(guide['zone.shoals']!.tidal.map(({ mob }) => mob)).toEqual(['mob.landlord']);
  });
  it('is empty for a content without any of it', () => expect(shoalGuideOf({})).toEqual({}));
});
