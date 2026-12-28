/** D2 (docs/milestones/D2.md): who may go along and what he says, baked in as `__COMPANION_GUIDE__`; null while companions sleep: then nothing of them is shown. */
import type { CompanionGuide } from '@ronnage/content-schema';

/** Null outside a Vite build, too (tests pass their own). */
export function bakedCompanionGuide(): CompanionGuide | null {
  return typeof __COMPANION_GUIDE__ === 'undefined' ? null : __COMPANION_GUIDE__;
}

let known = false;
/** Somebody goes with the character that is in the world, or sits at home for it: only then the settings speak of him. */
export const hasCompanion = (): boolean => known;
export const setHasCompanion = (has: boolean): void => void (known = has);
