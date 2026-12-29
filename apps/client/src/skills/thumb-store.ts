/**
 * What the player put under the right thumb, kept per character (`ronnage.thumb.v1.<characterId>`) and in the account
 * (section `thumb`, docs/modules/client-account-settings.md). One row for every first button of an answer (R3) and one without an
 * answer: another answer has other buttons, so it begins as it should and the old row is there when the answer comes back.
 * Broken data counts as nothing stored; without a storage it lives in memory.
 */
import { THUMB_PLACES, type ThumbRow } from './thumb-places';

const VERSION = 1;
/** More rows than there are answers of a class are no work of this client. */
const MAX_ROWS = 6;
/** Longest id of a skill that is kept. */
const MAX_ID = 40;
export const thumbKey = (characterId: string): string => `ronnage.thumb.v1.${characterId}`;

/** By the skill behind the first button of the answer, '' = without an answer. */
export type ThumbRows = Readonly<Record<string, ThumbRow>>;

const isPlace = (value: unknown): value is string | null =>
  value === null || (typeof value === 'string' && value !== '' && value.length <= MAX_ID);

export function parseThumb(raw: string | null): ThumbRows | null {
  if (raw === null) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null) return null;
    const { v, by } = value as Record<string, unknown>;
    if (v !== VERSION || typeof by !== 'object' || by === null) return null;
    return Object.fromEntries(
      Object.entries(by)
        .filter(
          (entry): entry is [string, (string | null)[]] =>
            entry[0].length <= MAX_ID &&
            Array.isArray(entry[1]) &&
            entry[1].length === THUMB_PLACES &&
            entry[1].every(isPlace),
        )
        .slice(0, MAX_ROWS),
    );
  } catch {
    return null;
  }
}

export class ThumbStore {
  private rows: ThumbRows;

  constructor(
    private readonly storage: Pick<Storage, 'getItem' | 'setItem'> | null,
    private readonly key: string,
  ) {
    let raw: string | null = null;
    try {
      raw = storage?.getItem(key) ?? null;
    } catch {
      // A disabled storage: memory only.
    }
    this.rows = parseThumb(raw) ?? {};
  }

  /** Null = the player never chose anything with this answer. */
  of(answer: string | null): ThumbRow | null {
    const key = answer ?? '';
    return Object.hasOwn(this.rows, key) ? (this.rows[key] ?? null) : null;
  }

  put(answer: string | null, row: ThumbRow): void {
    this.rows = { ...this.rows, [answer ?? '']: [...row] };
    try {
      this.storage?.setItem(this.key, JSON.stringify({ v: VERSION, by: this.rows }));
    } catch {
      // Full or disabled: it holds until the page is closed.
    }
  }
}
