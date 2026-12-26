/**
 * R2.4: the encounters as the content knows them, baked in as `__ENCOUNTER_GUIDE__`. What goes on comes from the server
 * (`encounter_state`), by the ids of this guide. Tests pass a guide: the Vite define does not exist under Vitest.
 */
import type { EncounterGuide } from '@ronnage/content-schema';

/** The baked guide; empty outside a Vite build and for a content without encounters. */
export function bakedEncounterGuide(): readonly EncounterGuide[] {
  return typeof __ENCOUNTER_GUIDE__ === 'undefined' ? [] : __ENCOUNTER_GUIDE__;
}

interface Ground {
  readonly x: number;
  readonly z: number;
}

/** A thing of a quest this near to a bowl belongs into it (m): the character stands beside, the bowl is solid. */
const INTO_BOWL_M = 4;
/** Rim of the bowl over the ground (m, `keepers_bowl`). */
export const BOWL_RIM_M = 0.95;

/** Where the bowl is from a point beside it, null = there is none. */
export function bowlBeside(
  at: Ground,
  guide: readonly EncounterGuide[] = bakedEncounterGuide(),
): { readonly dx: number; readonly dz: number; readonly up: number } | null {
  const bowl = guide.find(
    ({ object }) => Math.hypot(object.x - at.x, object.z - at.z) <= INTO_BOWL_M,
  );
  return bowl ? { dx: bowl.object.x - at.x, dz: bowl.object.z - at.z, up: BOWL_RIM_M } : null;
}

/** The map marks the place of a bowl with an ordinary camp fire: the layer of the encounters draws that one itself. */
export const isBowlFire = (
  { model, x, z }: Ground & { readonly model: string },
  guide: readonly EncounterGuide[] = bakedEncounterGuide(),
): boolean =>
  model === 'campfire' && guide.some(({ object }) => Math.hypot(object.x - x, object.z - z) <= 1);
