/**
 * People who look good: who stands on the stage when somebody comes to create a character, and the rules „Náhodně“ draws
 * others by. An eye chose what goes together (skin, hair, cloth). Ids are those of content/appearance.yaml; the catalog of the
 * server still decides what exists (`appearance-model.ts` completes and filters every look), and what a character without a look has
 * stays with its class (content/classes).
 */
import type { Appearance } from '@ronnage/shared';

/** The class whose person opens the screen. */
const OPENING_CLASS = 'class.rune_mage';

export function openingClassOf(classes: readonly { readonly id: string }[]): string | null {
  return (classes.find(({ id }) => id === OPENING_CLASS) ?? classes[0])?.id ?? null;
}

const FIRST: Readonly<Record<string, Readonly<Record<string, Appearance>>>> = {
  'class.rune_mage': {
    slender: {
      skin: 'fair',
      hair: 'long',
      hair_color: 'copper',
      beard: 'none',
      outfit_color: 'sky',
    },
    sturdy: {
      skin: 'olive',
      hair: 'long',
      hair_color: 'ash',
      beard: 'full',
      outfit_color: 'slate',
    },
  },
  'class.warden': {
    sturdy: {
      skin: 'fair',
      hair: 'parted',
      hair_color: 'chestnut',
      beard: 'full',
      outfit_color: 'wine',
    },
    slender: {
      skin: 'olive',
      hair: 'long',
      hair_color: 'dark_brown',
      beard: 'none',
      outfit_color: 'wine',
    },
  },
};

/** The first person of a class with a body, null = the class has none of its own. */
export function firstPerson(classId: string, body: string): Appearance | null {
  const person = FIRST[classId]?.[body];
  return person ? { body, ...person } : null;
}

interface Complexion {
  readonly skin: string;
  readonly hair: readonly string[];
  readonly cloth: readonly string[];
}

const COMPLEXIONS: readonly Complexion[] = [
  { skin: 'pale', hair: ['copper', 'blond', 'black'], cloth: ['moss', 'slate', 'wine'] },
  { skin: 'fair', hair: ['chestnut', 'blond', 'dark_brown'], cloth: ['natural', 'sky', 'wine'] },
  { skin: 'olive', hair: ['dark_brown', 'chestnut', 'black'], cloth: ['wine', 'natural', 'moss'] },
  { skin: 'tan', hair: ['dark_brown', 'black', 'chestnut'], cloth: ['sky', 'natural', 'sand'] },
  { skin: 'brown', hair: ['black', 'dark_brown'], cloth: ['sand', 'wine', 'moss'] },
  { skin: 'deep', hair: ['black', 'dark_brown'], cloth: ['natural', 'sand', 'wine'] },
];
/** Grey and white hair is somebody older: rarely, and it goes with every skin. */
const OLDER_HAIR = ['ash', 'white'];
const OLDER_CHANCE = 0.12;

/** Grey or white hair. */
export const isOlder = (look: Appearance): boolean => OLDER_HAIR.includes(look.hair_color ?? '');

/** Undyed cloth is beige: with grey hair or the palest skin somebody would vanish in it. */
const UNDYED = 'natural';
const COLOURED = ['moss', 'slate', 'wine', 'sky'];
/** Haircuts by body, the likelier ones more often. */
const CUTS: Readonly<Record<string, readonly string[]>> = {
  sturdy: ['short', 'short', 'parted', 'parted', 'long', 'none'],
  slender: ['long', 'long', 'long', 'buns', 'buns', 'buns', 'short'],
};
const BEARD_CHANCE = 0.5;

/** One of `list`; a broken `random` picks the first one. */
export function pick<T>(list: readonly T[], random: () => number): T | undefined {
  const roll = random();
  const at = Math.floor((Number.isFinite(roll) ? roll : 0) * list.length);
  return list[Math.min(Math.max(at, 0), list.length - 1)];
}

/** Somebody by chance with this body, `random` in [0, 1). */
export function drawnPerson(body: string, random: () => number): Appearance {
  const { skin, hair, cloth } = pick(COMPLEXIONS, random)!;
  const older = random() < OLDER_CHANCE;
  const cuts = (CUTS[body] ?? CUTS.slender!).filter(
    (id) => !(older && body === 'slender' && id === 'short'),
  );
  const cut = pick(cuts, random)!;
  const color = pick(older ? OLDER_HAIR : hair, random)!;
  // A bald head without a beard has no colour at all; with one it is somebody.
  const beard = body === 'sturdy' && (cut === 'none' || random() < BEARD_CHANCE);
  return {
    body,
    ...{ skin, hair: cut, hair_color: color, beard: beard ? 'full' : 'none' },
    outfit_color: pick(
      older ? cloth.filter((id) => id !== UNDYED).concat(COLOURED) : cloth,
      random,
    )!,
  };
}
