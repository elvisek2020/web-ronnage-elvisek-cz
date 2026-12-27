/**
 * In-memory DiscoveryRepository (M6.2): the default `ZoneRoomDeps.discoveries` (room tests,
 * servers without a database) and a test double with switchable failures. Same semantics as the
 * drizzle repository (persistence/discoveries.ts, W2).
 */
import type { DiscoveryRepository, DiscoveryRow } from '../characters/discoveries';

export interface MemoryDiscoveryRepository extends DiscoveryRepository {
  /** Stored rows per `${characterId}|${zoneId}` (copies are handed out). */
  readonly rows: Map<string, DiscoveryRow[]>;
  failLoads: boolean;
  failAdds: boolean;
}

const keyOf = (characterId: string, zoneId: string) => `${characterId}|${zoneId}`;
const order = (a: DiscoveryRow, b: DiscoveryRow) =>
  a.kind === b.kind
    ? a.refId < b.refId
      ? -1
      : a.refId > b.refId
        ? 1
        : 0
    : a.kind < b.kind
      ? -1
      : 1;

export function createMemoryDiscoveryRepository(): MemoryDiscoveryRepository {
  const rows = new Map<string, DiscoveryRow[]>();
  const repository: MemoryDiscoveryRepository = {
    rows,
    failLoads: false,
    failAdds: false,
    load(characterId, zoneId) {
      if (repository.failLoads) return Promise.reject(new Error('database unavailable'));
      const stored = rows.get(keyOf(characterId, zoneId)) ?? [];
      return Promise.resolve(stored.map((row) => ({ ...row })).sort(order));
    },
    add(characterId, zoneId, added) {
      if (repository.failAdds) return Promise.reject(new Error('database unavailable'));
      const key = keyOf(characterId, zoneId);
      const stored = rows.get(key) ?? [];
      for (const row of added) {
        if (!stored.some((s) => s.kind === row.kind && s.refId === row.refId)) {
          const { foundAtMs = Date.now(), kind, refId } = row;
          stored.push(kind === 'find' ? { kind, refId, foundAtMs } : { kind, refId });
        }
      }
      rows.set(key, stored.sort(order));
      return Promise.resolve();
    },
  };
  return repository;
}
