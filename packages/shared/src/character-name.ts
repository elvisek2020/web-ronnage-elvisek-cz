/**
 * Character name rules shared by the server (authoritative check on POST /api/characters) and
 * the client (instant feedback). Numbers come from `balance.character` in content/balance.yaml.
 */
import type { CharacterRules } from '@ronnage/content-schema';

export interface CharacterNameRules {
  readonly minLength: number;
  readonly maxLength: number;
  /** Lower-case a-z, compared against the name folded to lower case without diacritics. */
  readonly reservedNames: readonly string[];
  /** The same for the first letters of a new name (`balance.character.reserved_beginnings`); absent = the rules do not say. */
  readonly reservedBeginnings?: readonly string[];
}

export type CharacterNameResult =
  /** `name` = display form (NFC, trimmed, first letter upper-cased); `key` = uniqueness key. */
  { ok: true; name: string; key: string } | { ok: false; reason: 'invalid' | 'reserved' };

/** Letters a name may contain: English alphabet plus Czech letters with diacritics. */
const NAME_PATTERN = /^[A-Za-zÁČĎÉĚÍŇÓŘŠŤÚŮÝŽáčďéěíňóřšťúůýž]+$/u;

export function characterNameRules(rules: CharacterRules): CharacterNameRules {
  return {
    minLength: rules.name.min_length,
    maxLength: rules.name.max_length,
    reservedNames: rules.reserved_names,
    reservedBeginnings: rules.reserved_beginnings ?? [],
  };
}

/** Uniqueness key: NFC + Czech lower case. "Bořek" and "BOŘEK" collide, "Borek" does not. */
export function characterNameKey(name: string): string {
  return name.normalize('NFC').toLocaleLowerCase('cs');
}

/** Lower case without diacritics ("Správce" -> "spravce"); used for the reserved-name check. */
export function foldCharacterName(name: string): string {
  return name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/**
 * Validates and normalises a requested name: NFC, trimmed, only letters (no spaces, digits or
 * punctuation), length in code points within the rules, not reserved. Does not check uniqueness.
 */
export function validateCharacterName(raw: string, rules: CharacterNameRules): CharacterNameResult {
  const trimmed = raw.normalize('NFC').trim();
  const length = [...trimmed].length;
  if (length < rules.minLength || length > rules.maxLength || !NAME_PATTERN.test(trimmed)) {
    return { ok: false, reason: 'invalid' };
  }
  if (rules.reservedNames.includes(foldCharacterName(trimmed))) {
    return { ok: false, reason: 'reserved' };
  }
  const name = trimmed.charAt(0).toLocaleUpperCase('cs') + trimmed.slice(1);
  return { ok: true, name, key: characterNameKey(name) };
}

/**
 * A capital „I“ among small letters reads as a small „l“ (EIvisek), a small „l“ among capitals as a capital „I“ (MlLOS). The first
 * letter is always a capital, so it deceives nobody.
 */
function hasLookAlike(name: string): boolean {
  const rest = name.slice(1);
  return (/[IÍ]/u.test(rest) && /\p{Ll}/u.test(rest)) || /\p{Lu}l(?:\p{Lu}|$)/u.test(name);
}

/**
 * What a player may call a NEW character: `validateCharacterName`, and besides it neither begins like the staff nor imitates
 * another name by its shape. Names from before these rules and those of the bots never pass through here.
 */
export function validateNewCharacterName(
  raw: string,
  rules: CharacterNameRules,
): CharacterNameResult {
  const result = validateCharacterName(raw, rules);
  if (!result.ok) return result;
  const folded = foldCharacterName(result.name);
  const isLikeStaff = (rules.reservedBeginnings ?? []).some((word) => folded.startsWith(word));
  return isLikeStaff || hasLookAlike(result.name) ? { ok: false, reason: 'reserved' } : result;
}
