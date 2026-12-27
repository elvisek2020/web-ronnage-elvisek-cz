/** P1 (docs/milestones/T1.md §4.2): shape checks of `tide_carry`, `finds` and `find_found`; null = drop the message. */
import type { FindFoundMessage, FindsMessage, TideCarryMessage } from '@ronnage/protocol';

const recordOf = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;

export function toTideCarry(value: unknown): TideCarryMessage | null {
  const message = recordOf(value);
  if (!message) return null;
  if (message.carry === null) return { carry: null };
  const { dir, remainingMs } = recordOf(message.carry) ?? {};
  return typeof dir === 'number' &&
    Number.isFinite(dir) &&
    typeof remainingMs === 'number' &&
    remainingMs >= 0
    ? { carry: { dir, remainingMs } }
    : null;
}

export function toFinds(value: unknown): FindsMessage | null {
  const { found, place } = recordOf(value) ?? {};
  if (!Array.isArray(found) || !found.every((id) => typeof id === 'string')) return null;
  if (place !== null && !(Number.isInteger(place) && (place as number) >= 0)) return null;
  return { found, place: place as number | null };
}

export function toFindFound(value: unknown): FindFoundMessage | null {
  const { id } = recordOf(value) ?? {};
  return typeof id === 'string' && id !== '' ? { id } : null;
}
