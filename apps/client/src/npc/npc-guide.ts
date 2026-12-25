/**
 * M6 (docs/milestones/M6.md §4.1): the people of every zone baked into the build (`__NPC_GUIDE__`,
 * `npcGuideOf` of @ronnage/content-schema, vite.config.ts). Presentation only, the server decides.
 *
 * Tests never call `bakedNpcGuide()` (no Vite define under Vitest): pass a guide explicitly.
 */
import type { NpcGuide, NpcGuideEntry } from '@ronnage/content-schema';

/** The baked guide, null when the build has none (older bundle) or outside a Vite build. */
export function bakedNpcGuide(): NpcGuide | null {
  return typeof __NPC_GUIDE__ === 'undefined' ? null : __NPC_GUIDE__;
}

/** The people of one zone in content order (the index is the pick id, `PICK_IDS.person`). */
export function npcsOfZone(guide: NpcGuide | null, zoneId: string): readonly NpcGuideEntry[] {
  return guide && Object.hasOwn(guide.zones, zoneId) ? (guide.zones[zoneId] ?? []) : [];
}
