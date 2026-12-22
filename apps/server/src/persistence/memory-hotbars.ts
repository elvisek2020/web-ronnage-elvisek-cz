/**
 * In-memory HotbarRepository (M7, ADR 0032): the `ZoneRoomDeps.hotbars` default (room tests and
 * servers without a database keep bars for the process lifetime) and a test double with switchable
 * failures. Same semantics as the drizzle repository (persistence/hotbars.ts).
 */
import {
  hotbarRowsOf,
  type HotbarRepository,
  type HotbarRow,
  type HotbarSlots,
} from '../characters/hotbars';

export interface MemoryHotbarRepository extends HotbarRepository {
  /** Stored rows per character id (copies are handed out). */
  readonly rows: Map<string, HotbarRow[]>;
  /** Every `save` call in order (also failed ones): character id and the rows written. */
  readonly saves: Array<{ characterId: string; rows: HotbarRow[] }>;
  /** `load` rejects while true (a database outage). */
  failLoads: boolean;
  /** `save` rejects while true (nothing is stored). */
  failSaves: boolean;
}

export function createMemoryHotbarRepository(): MemoryHotbarRepository {
  const rows = new Map<string, HotbarRow[]>();
  const saves: Array<{ characterId: string; rows: HotbarRow[] }> = [];
  const repository: MemoryHotbarRepository = {
    rows,
    saves,
    failLoads: false,
    failSaves: false,

    load(characterId: string): Promise<HotbarRow[]> {
      if (repository.failLoads) return Promise.reject(new Error('database unavailable'));
      const stored = rows.get(characterId) ?? [];
      return Promise.resolve(stored.map((row) => ({ ...row })));
    },

    save(characterId: string, slots: HotbarSlots): Promise<void> {
      let written: HotbarRow[];
      try {
        written = hotbarRowsOf(slots);
      } catch (err) {
        return Promise.reject(err instanceof Error ? err : new Error(String(err)));
      }
      saves.push({ characterId, rows: written.map((row) => ({ ...row })) });
      if (repository.failSaves) return Promise.reject(new Error('database unavailable'));
      rows.set(characterId, written);
      return Promise.resolve();
    },
  };
  return repository;
}
