/** What a new character starts with, for players (`CharacterService.create`) and for guests (`GuestService.start`, G1) alike. */
import type { ContentBundle } from '@ronnage/content-schema';
import type { HttpErrorParams } from '@ronnage/protocol';
import { appearanceRulesOf, derivePlayerStats, validateAppearance } from '@ronnage/shared';
import type { NewCharacterInput } from './types';

export interface NewCharacterRequest {
  readonly classId: string;
  /** M4.3: requested `slot -> option`; absent slots take the class defaults. */
  readonly appearance?: Readonly<Record<string, string>> | undefined;
}

export type NewCharacterStart =
  | { readonly ok: true; readonly start: Omit<NewCharacterInput, 'accountId' | 'name' | 'nameKey'> }
  | {
      readonly ok: false;
      readonly error: 'class_unknown' | 'appearance_invalid';
      readonly params?: HttpErrorParams;
    };

/** Class, then look; the values of the first level and the place come from the content. */
export function newCharacterStart(
  content: ContentBundle,
  request: NewCharacterRequest,
): NewCharacterStart {
  const characterClass = Object.hasOwn(content.classes, request.classId)
    ? content.classes[request.classId]
    : undefined;
  if (!characterClass) return { ok: false, error: 'class_unknown' };

  const look = validateAppearance(
    request.appearance,
    appearanceRulesOf(content),
    characterClass.id,
  );
  if (!look.ok) {
    return {
      ok: false,
      error: 'appearance_invalid',
      ...(look.slot === undefined ? {} : { params: { slot: look.slot } }),
    };
  }

  const zone = content.zones[characterClass.starting_zone];
  if (!zone) {
    // content-build validates references, so this is a broken bundle, not a client error.
    throw new Error(
      `class ${characterClass.id} starts in unknown zone ${characterClass.starting_zone}`,
    );
  }
  // M4: start at full level-1 derived HP/MP (attributes change them from the class base).
  const { maxHp, maxMp } = derivePlayerStats(characterClass, 1, content.balance);
  return {
    ok: true,
    start: {
      classId: characterClass.id,
      zoneId: zone.id,
      x: zone.spawn_point.x,
      z: zone.spawn_point.z,
      hp: maxHp,
      mp: maxMp,
      appearance: look.appearance,
    },
  };
}
