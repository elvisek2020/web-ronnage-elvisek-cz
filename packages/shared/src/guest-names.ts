/**
 * G1 (ADR 0098): the names the server gives to guests (`content/guests.yaml`, `names`). Such a name always means somebody who cannot write, so
 * players may not choose one, and a character that has one is silent whoever owns it.
 */
import type { GuestsContent } from '@ronnage/content-schema';
import { characterNameKey, foldCharacterName } from './character-name';

export interface GuestNames {
  /** Every name with its uniqueness key, in the order of the list. */
  readonly all: readonly { readonly name: string; readonly key: string }[];
  /** Whether `name` is one of them, however it is capitalised. Nothing else is closed: `Hostivít` is a name like any other. */
  has(name: string): boolean;
  /** Whether `name` reads like one of them, also without the accents (`HostTichyRys`): nobody may choose it. */
  resembles(name: string): boolean;
}

/** `guests` absent (no such content): nobody has a given name. */
export function guestNamesOf(guests: Pick<GuestsContent, 'names'> | undefined): GuestNames {
  const { prefix, adjectives, nouns } = guests?.names ?? { prefix: '', adjectives: [], nouns: [] };
  const all = adjectives.flatMap((adjective) =>
    nouns.map((noun) => {
      const name = `${prefix}${adjective}${noun}`;
      return { name, key: characterNameKey(name) };
    }),
  );
  const keys = new Set(all.map(({ key }) => key));
  const folded = new Set(all.map(({ name }) => foldCharacterName(name)));
  return {
    all,
    has: (name) => keys.has(characterNameKey(name.trim())),
    resembles: (name) => folded.has(foldCharacterName(name.trim())),
  };
}
