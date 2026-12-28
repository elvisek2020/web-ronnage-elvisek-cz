/** How long a movement rejection stays on screen (ms). */
export const MOVE_NOTICE_MS = 2_500;
/** Reading at an easy pace, one looks at the game first. */
const MS_PER_CHARACTER = 60;
const LONGEST_MS = 10_000;

/**
 * How long a short notice stays: a few words as ever, a whole sentence until it has been read (H1: the last page of the book of service in the castle has 160
 * characters and was gone after two and a half seconds). Pure.
 */
export const noticeMsOf = (text: string): number =>
  Math.min(LONGEST_MS, Math.max(MOVE_NOTICE_MS, text.length * MS_PER_CHARACTER));
