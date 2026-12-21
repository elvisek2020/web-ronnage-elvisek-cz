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
