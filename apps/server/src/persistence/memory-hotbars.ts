/**
 * In-memory HotbarRepository (M7, ADR 0032): the `ZoneRoomDeps.hotbars` default (room tests and
 * servers without a database keep bars for the process lifetime) and a test double with switchable
 * failures. Same semantics as the drizzle repository (persistence/hotbars.ts).
 */
import {
  DEFAULT_STORED_HOTBAR,
  hotbarRowsOf,
  type HotbarRepository,
  type HotbarRow,
  type HotbarSlots,
  type StoredHotbar,
} from '../characters/hotbars';

export interface MemoryHotbarRepository extends HotbarRepository {
  /** Stored rows per character id (copies are handed out). */
  readonly rows: Map<string, HotbarRow[]>;
  /** `character.skills_offered` per character id (missing = the default). */
  readonly offered: Map<string, number>;
  /** Every `save` call in order (also failed ones). */
  readonly saves: Array<{ characterId: string; rows: HotbarRow[]; offered: number }>;
  /** `load` rejects while true (a database outage). */
  failLoads: boolean;
  /** `save` rejects while true (nothing is stored). */
  failSaves: boolean;
}

export function createMemoryHotbarRepository(): MemoryHotbarRepository {
  const rows = new Map<string, HotbarRow[]>();
  const offered = new Map<string, number>();
  const saves: MemoryHotbarRepository['saves'] = [];
  const repository: MemoryHotbarRepository = {
    rows,
    offered,
    saves,
    failLoads: false,
    failSaves: false,

    load(characterId: string): Promise<StoredHotbar> {
      if (repository.failLoads) return Promise.reject(new Error('database unavailable'));
      const stored = rows.get(characterId) ?? [];
      return Promise.resolve({
        rows: stored.map((row) => ({ ...row })),
        offered: offered.get(characterId) ?? DEFAULT_STORED_HOTBAR.offered,
      });
    },

    save(characterId: string, slots: HotbarSlots, count: number): Promise<void> {
      let written: HotbarRow[];
      try {
        written = hotbarRowsOf(slots);
      } catch (err) {
        return Promise.reject(err instanceof Error ? err : new Error(String(err)));
      }
      saves.push({ characterId, rows: written.map((row) => ({ ...row })), offered: count });
      if (repository.failSaves) return Promise.reject(new Error('database unavailable'));
      rows.set(characterId, written);
      offered.set(characterId, count);
      return Promise.resolve();
    },
  };
  return repository;
}
