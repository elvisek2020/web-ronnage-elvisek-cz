/** U1 (ADR 0106): why a search found somebody. */
import { characterNameKey } from '@ronnage/shared';

/**
 * Name of the deleted character that explains the hit; null when a row explains itself (its address or a live character has the text in it).
 * `deleted`: the last deleted first. `email` is null for a guest, whose placeholder nobody can find him by.
 */
export function deletedMatchOf(
  query: string | null,
  { email, live, deleted }: { email: string | null; live: string[]; deleted: string[] },
): string | null {
  if (query === null || email?.toLowerCase().includes(query.toLowerCase())) return null;
  const nameKey = characterNameKey(query);
  const isHit = (name: string) => characterNameKey(name).includes(nameKey);
  return live.some(isHit) ? null : (deleted.find(isHit) ?? null);
}
