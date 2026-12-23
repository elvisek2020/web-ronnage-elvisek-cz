/** M6: small text helpers of the „Runová kniha“ windows. Pure. */

const NUMBER = new Intl.NumberFormat('cs-CZ');

/** `1 234 567`. */
export const num = (value: number): string => NUMBER.format(value);

/** Binds Czech one-letter prepositions and conjunctions to the next word (no `k` at a line's end). */
export const bindShort = (text: string): string =>
  text.replace(
    /(^|[\s(„])((?:[kosuvzai] )+)(?=\S)/giu,
    (_, before: string, words: string) => before + words.replaceAll(' ', '\u00a0'),
  );
