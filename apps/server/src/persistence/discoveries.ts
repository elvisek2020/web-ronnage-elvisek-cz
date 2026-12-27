/**
 * Drizzle implementation of DiscoveryRepository (M6.2, ADR 0040, docs/milestones/M6.2.md §6.6).
 * Semantics are documented on the interface in characters/discoveries.ts: insert-only,
 * `INSERT … ON CONFLICT DO NOTHING`, so retries and duplicates never fail and never duplicate.
 */
import { and, asc, eq } from 'drizzle-orm';
import type { DiscoveryRepository, DiscoveryRow } from '../characters/discoveries';
import type { Db } from './db';
import { isUuid } from './pg-errors';
import { characterDiscovery } from './schema';

export function createDiscoveryRepository(db: Db): DiscoveryRepository {
  return {
    async load(characterId: string, zoneId: string): Promise<DiscoveryRow[]> {
      // A malformed id can own no rows (and would make postgres reject the uuid cast).
      if (!isUuid(characterId)) return [];
      const rows = await db
        .select({
          kind: characterDiscovery.kind,
          refId: characterDiscovery.refId,
          at: characterDiscovery.discoveredAt,
        })
        .from(characterDiscovery)
        .where(
          and(
            eq(characterDiscovery.characterId, characterId),
            eq(characterDiscovery.zoneId, zoneId),
          ),
        )
        .orderBy(asc(characterDiscovery.kind), asc(characterDiscovery.refId));
      return rows.map(({ at, kind, refId }) =>
        kind === 'find' ? { kind, refId, foundAtMs: at.getTime() } : { kind, refId },
      );
    },

    async add(characterId: string, zoneId: string, rows: readonly DiscoveryRow[]): Promise<void> {
      if (rows.length === 0) return;
      await db
        .insert(characterDiscovery)
        .values(
          rows.map(({ foundAtMs, kind, refId }) => ({
            characterId,
            zoneId,
            kind,
            refId,
            ...(foundAtMs === undefined ? {} : { discoveredAt: new Date(foundAtMs) }),
          })),
        )
        .onConflictDoNothing();
    },
  };
}
