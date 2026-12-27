/**
 * M6.2 (ADR 0040, docs/milestones/M6.2.md §6.6): stored discoveries of a character (table
 * `character_discovery`). The room loads them in `onAuth` (failure = only `known_by_default`
 * stones, never a join error) and adds every `discovery.found` (insert-only, idempotent).
 *
 * FINAL CONTRACT (designer). The drizzle implementation (persistence/discoveries.ts) is W2's.
 */
import type { SimDiscoveryKind } from '@ronnage/sim';

/** One stored discovery. */
export interface DiscoveryRow {
  kind: SimDiscoveryKind;
  /** Waystone id, landmark area id or id of a find (snake_case, 1–32 characters). */
  refId: string;
  /** P1: only a `find` has it: there is one a day (epoch ms). */
  foundAtMs?: number;
}

export interface DiscoveryRepository {
  /** Discoveries of the character in the zone, sorted by kind then ref id. */
  load(characterId: string, zoneId: string): Promise<DiscoveryRow[]>;
  /**
   * Stores the rows (`INSERT … ON CONFLICT DO NOTHING`, one statement); already stored rows are
   * ignored, so retries and duplicates are harmless. Rejects on a database error (the room logs
   * it and retries the same rows once on the next autosave).
   */
  add(characterId: string, zoneId: string, rows: readonly DiscoveryRow[]): Promise<void>;
}
