/**
 * M4.3 (docs/milestones/M4.3.md §12): every bot creates its character with a random, valid
 * appearance from the `/api/meta` catalog, so a load test exercises the server validation and the
 * `PlayerState.appearance` projection. Pure and seeded (reproducible per bot index).
 */
import type { MetaResponse } from '@ronnage/protocol';
import type { Random } from './nav';

/**
 * One offered option per slot (no class limit, or allowed for `classId`), picked with `random`.
 * Slots without an offered option are left out (the server fills in the class default).
 */
export function randomAppearance(
  catalog: MetaResponse['appearance'],
  classId: string,
  random: Random,
): Record<string, string> {
  const selection: Record<string, string> = {};
  for (const slot of catalog.slots) {
    const offered = slot.options.filter(
      (option) => option.classes === undefined || option.classes.includes(classId),
    );
    if (offered.length === 0) continue;
    const index = Math.min(offered.length - 1, Math.floor(random() * offered.length));
    const option = offered[index];
    if (option) selection[slot.id] = option.id;
  }
  return selection;
}
