/**
 * M4.19: identities of bots, shared by the load tool (`tools/loadtest`) and the server that creates its own
 * bots (`apps/server/src/bots`): Czech-looking letter-only names, classes, valid random looks. Pure and
 * deterministic. The browser client does not use it.
 */

/** Uniform float in [0, 1). */
export type Random = () => number;

/** mulberry32: small seeded PRNG so everything a bot does is reproducible from its index. */
export function seededRandom(seed: number): Random {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 0x1_0000_0000;
  };
}

/** What `randomAppearance` needs of the catalog (`/api/meta` `appearance` has this shape). */
export interface OfferedAppearance {
  readonly slots: readonly {
    readonly id: string;
    readonly options: readonly {
      readonly id: string;
      readonly classes?: readonly string[] | undefined;
    }[];
  }[];
}

/**
 * One offered option per slot (no class limit, or allowed for `classId`), picked with `random`.
 * Slots without an offered option are left out (the server fills in the class default).
 */
export function randomAppearance(
  catalog: OfferedAppearance,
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

/*
 * Name parts. The server compares names case-insensitively and without diacritics, so every part
 * list stays unique after that folding (no S next to Š, no a next to á) and different indices give
 * different names. Names are 6-13 letters, inside the 3-16 limit of balance.yaml.
 */
// prettier-ignore
const ONSETS = [
  'B', 'Br', 'Č', 'Ch', 'D', 'Dr', 'H', 'Hr', 'J', 'K', 'Kr', 'L', 'M', 'Ml',
  'N', 'P', 'Pr', 'R', 'S', 'Sl', 'St', 'T', 'Tr', 'V', 'Vl', 'Z', 'Zd', 'Hl',
] as const;
const VOWELS = ['a', 'e', 'i', 'o', 'u', 'y'] as const;
// prettier-ignore
const ENDINGS = ['slav', 'mír', 'bor', 'dek', 'ka', 'na', 'vín', 'lík', 'mil', 'ner', 'šek'] as const;

/** Number of distinct base names. */
export const BOT_NAME_SPACE =
  ONSETS.length * VOWELS.length * ONSETS.length * VOWELS.length * ENDINGS.length;

/** FNV-1a (32-bit) of a string; spreads different prefixes over the name space. */
export function hashText(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function digit<T>(list: readonly T[], value: { n: number }): T {
  const item = list[value.n % list.length] as T;
  value.n = Math.floor(value.n / list.length);
  return item;
}

/**
 * Deterministic character name of a bot, e.g. "Brodyslav". Different indices of one prefix never
 * collide; another prefix starts at another offset of the name space.
 */
export function botCharacterName(prefix: string, index: number): string {
  const value = { n: (hashText(prefix) + index) % BOT_NAME_SPACE };
  const first = digit(ONSETS, value);
  const v1 = digit(VOWELS, value);
  const second = digit(ONSETS, value).toLowerCase();
  const v2 = digit(VOWELS, value);
  const ending = digit(ENDINGS, value);
  return `${first}${v1}${second}${v2}${ending}`;
}

const SUFFIX_LETTERS = 'abcdefghijklmnopqrstuvwxyz';
const MAX_NAME_LENGTH = 16;

/**
 * Variant `attempt` of a taken name (attempt 0 = the name itself): letters appended
 * (a, b, …, z, aa, ab, …), the base shortened if needed to stay within 16 letters.
 */
export function nameVariant(name: string, attempt: number): string {
  if (attempt <= 0) return name;
  // Bijective base 26: 1 -> a, 26 -> z, 27 -> aa.
  let suffix = '';
  let n = attempt;
  while (n > 0) {
    n--;
    suffix = SUFFIX_LETTERS.charAt(n % SUFFIX_LETTERS.length) + suffix;
    n = Math.floor(n / SUFFIX_LETTERS.length);
  }
  return name.slice(0, MAX_NAME_LENGTH - suffix.length) + suffix;
}

/** Classes alternate by bot index over the class ids in sorted order. */
export function botClassId(classIds: readonly string[], index: number): string {
  const sorted = [...classIds].sort();
  const classId = sorted[index % sorted.length];
  if (classId === undefined) throw new RangeError('no playable classes');
  return classId;
}
