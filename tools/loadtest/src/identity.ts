/**
 * Deterministic identities of the bots (docs/milestones/M2.md §8.2): account e-mails on the
 * reserved `.test` TLD, Czech-looking letter-only character names and classes. Pure.
 */

/** Domain of every bot account (reserved TLD, never a real mailbox). */
export const BOT_EMAIL_DOMAIN = 'loadtest.ronnage.test';

/** Env variable with the password of every bot account (see tools/loadtest/.env.example). */
export const LOADTEST_PASSWORD_ENV = 'RONNAGE_LOADTEST_PASSWORD';

/**
 * Test-only default, identical to tools/loadtest/.env.example. Never used for a real account and
 * never printed. Override it (env or tools/loadtest/.env) when running against a shared server.
 */
const DEFAULT_LOADTEST_PASSWORD = 'loadtest-test-only-Vm2L8xcIC6YLSm7SkAzSeLdJ';

export function loadtestPassword(env: NodeJS.ProcessEnv = process.env): string {
  const value = env[LOADTEST_PASSWORD_ENV];
  return value !== undefined && value !== '' ? value : DEFAULT_LOADTEST_PASSWORD;
}

/** `<prefix>-NNN@loadtest.ronnage.test` for the 0-based bot index (NNN = index + 1, 3 digits). */
export function botEmail(prefix: string, index: number): string {
  return `${prefix}-${String(index + 1).padStart(3, '0')}@${BOT_EMAIL_DOMAIN}`;
}

/** Bot label for logs and summaries (never the e-mail). */
export function botLabel(prefix: string, index: number): string {
  return `${prefix}-${String(index + 1).padStart(3, '0')}`;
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
export const NAME_SPACE =
  ONSETS.length * VOWELS.length * ONSETS.length * VOWELS.length * ENDINGS.length;

/** FNV-1a (32-bit) of a string; spreads different prefixes over the name space. */
export function hash32(text: string): number {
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
  const value = { n: (hash32(prefix) + index) % NAME_SPACE };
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
