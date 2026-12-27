/**
 * M6 (docs/milestones/M6.md §4.1): the people of every zone baked into the build (`__NPC_GUIDE__`,
 * `npcGuideOf` of @ronnage/content-schema, vite.config.ts). Presentation only, the server decides.
 *
 * Tests never call `bakedNpcGuide()` (no Vite define under Vitest): pass a guide explicitly.
 */
import type { NpcGuide, NpcGuideEntry } from '@ronnage/content-schema';
import type { Walkers } from '../features/walkers/public';
import { isHere } from './presence';

/** The baked guide, null when the build has none (older bundle) or outside a Vite build. */
export function bakedNpcGuide(): NpcGuide | null {
  return typeof __NPC_GUIDE__ === 'undefined' ? null : __NPC_GUIDE__;
}

/** The people of one zone in content order (the index is the pick id, `PICK_IDS.person`). P4: every row, also one that is not there now (`isHere`). */
export function npcsOfZone(guide: NpcGuide | null, zoneId: string): readonly NpcGuideEntry[] {
  return guide && Object.hasOwn(guide.zones, zoneId) ? (guide.zones[zoneId] ?? []) : [];
}

/** M6.5: somebody where it is now; `to` = the stop it is on its way to, null or absent = it stands. */
export type PersonNow = NpcGuideEntry & { readonly to?: string | null };

/** Those of the people who are there for the own character (P4), where they are now: `placeOf` = the place of somebody who walks (M6.5), null = as in the guide. */
export const placed = (
  people: readonly NpcGuideEntry[],
  placeOf: Walkers['placeOf'],
): readonly PersonNow[] =>
  people.filter(isHere).map((entry) => ({ ...entry, ...placeOf(entry.id) }));

export const peopleNow = (
  guide: NpcGuide | null,
  zoneId: string,
  placeOf: Walkers['placeOf'],
): readonly PersonNow[] => placed(npcsOfZone(guide, zoneId), placeOf);
