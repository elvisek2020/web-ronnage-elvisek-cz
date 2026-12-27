/** G1 (docs/milestones/G1.md, ADR 0098): shape check of the S→C `gm_guests`, what the card „Hosté“ of „Správa hry“ shows. */
import type { GmGuestsMessage } from '@ronnage/protocol';

const COUNTS = ['present', 'max', 'today', 'perDay', 'kept'] as const;

/** A malformed message gives null: the card keeps the last one. */
export function toGmGuests(value: unknown): GmGuestsMessage | null {
  if (typeof value !== 'object' || value === null) return null;
  const { open, ...rest } = value as Record<string, unknown>;
  if (typeof open !== 'boolean') return null;
  const counts = {} as Record<(typeof COUNTS)[number], number>;
  for (const key of COUNTS) {
    const count = rest[key];
    if (!Number.isSafeInteger(count) || (count as number) < 0) return null;
    counts[key] = count as number;
  }
  return { open, ...counts };
}
