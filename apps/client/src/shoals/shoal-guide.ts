/** The baked guide of the shoals (`shoal-guide-build.ts`); empty outside of a Vite build. */
import type { ShoalGuide, ShoalGuideZone } from './shoal-guide-build';

export type { ShoalGuide, ShoalGuideZone, TidalMob } from './shoal-guide-build';

export const bakedShoalGuide = (): ShoalGuide =>
  typeof __SHOAL_GUIDE__ === 'undefined' ? {} : __SHOAL_GUIDE__;

export const shoalZoneOf = (guide: ShoalGuide, zoneId: string): ShoalGuideZone | null =>
  Object.hasOwn(guide, zoneId) ? (guide[zoneId] ?? null) : null;
