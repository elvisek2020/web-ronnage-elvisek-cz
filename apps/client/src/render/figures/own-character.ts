/**
 * M6.5: the own character as the list of characters knows it, before the zone shows it. The lobby and the loading before
 * the world draw the same one, so what the world shows first is loaded already.
 */
import type { CharacterSummary } from '@ronnage/protocol';
import { withoutHead } from './wardrobe/pieces';

export interface OwnCharacter {
  readonly classId: string;
  /** Selection (`CharacterSummary.appearance`) or its encoded text. */
  readonly appearance: unknown;
  /** What it holds (item ids, '' = nothing) and wears (`encodeWorn`); absent = the list does not say. */
  readonly gear?: { readonly weapon: string; readonly offhand: string; readonly worn: string };
}

/** `hideHead` = the player does not want to see its helmet or hood (`interface.hideHead`). */
export function ownCharacterOf(
  { classId, appearance, gear }: Pick<CharacterSummary, 'classId' | 'appearance' | 'gear'>,
  hideHead: boolean,
): OwnCharacter {
  if (!gear) return { classId, appearance };
  const worn = hideHead ? withoutHead(gear.worn) : gear.worn;
  return { classId, appearance, gear: { ...gear, worn } };
}
