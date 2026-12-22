/**
 * M4.5 (docs/milestones/M4.5.md §5.4): the world guide baked into the build (`__WORLD_GUIDE__`,
 * vite.config.ts): named zone areas (area banner, map labels, compass town marker) and the
 * difficulty colour bands (`conBand` in @ronnage/shared). Presentation only.
 *
 * Tests never call `bakedWorldGuide()` (the Vite define does not exist under Vitest): pass a guide
 * explicitly (`TEST_WORLD_GUIDE` below or an own fixture).
 */
import type { WorldGuide, WorldGuideZone } from '@ronnage/content-schema';

/** The baked guide, null when the build has none (older bundle) or outside a Vite build. */
export function bakedWorldGuide(): WorldGuide | null {
  return typeof __WORLD_GUIDE__ === 'undefined' ? null : __WORLD_GUIDE__;
}

/** The guide of one zone; an empty one (no areas, no town) when unknown. */
export function zoneGuideOf(guide: WorldGuide | null, zoneId: string): WorldGuideZone {
  const zone = guide && Object.hasOwn(guide.zones, zoneId) ? guide.zones[zoneId] : undefined;
  return zone ?? { areas: [], town: null };
}

/** Small fixture for client unit tests (numbers as in content/balance.yaml at design time). */
export const TEST_WORLD_GUIDE: WorldGuide = {
  conBands: { trivial_max: -5, easy_max: -2, even_max: 1, hard_max: 3 },
  travel: { waystoneUseRadiusM: 5 },
  zones: {
    'zone.test': {
      areas: [
        {
          id: 'town',
          nameKey: 'area.test.town',
          kind: 'town',
          levelRange: null,
          rect: { x: 0, z: 0, width: 40, depth: 40 },
        },
        {
          id: 'meadow',
          nameKey: 'area.test.meadow',
          kind: 'wild',
          levelRange: { min: 1, max: 3 },
          rect: { x: 40, z: 0, width: 60, depth: 60 },
        },
      ],
      town: { x: 20, z: 20 },
    },
  },
};
