/**
 * In-memory QuestRepository (M6.1, ADR 0051): the default of `ZoneRoomDeps.quests` (room tests, servers
 * without a database). The rows live in a `MemoryQuestStore`, because three repositories write them,
 * like in the database: this one the running quests, `createMemoryInventoryRepository` the done rows
 * (`apply` with `quest`) and the memory CharacterRepository the XP marks (`saveState` with `questXp`).
 * Give all three the same store.
 */
import type {
  ActiveQuestRow,
  QuestLogChanges,
  QuestRepository,
  QuestRowKey,
  UnpaidQuestRow,
} from '../characters/quests';
import type { CharacterAnswer } from '../characters/types';

export interface MemoryQuestDoneRow extends UnpaidQuestRow {
  xpApplied: boolean;
}

/** The rows of both tables; insertion order = `accepted_at` / `completed_at`. */
export interface MemoryQuestStore {
  /** Character id → quest id → row (`character_quest`). */
  readonly active: Map<string, Map<string, ActiveQuestRow>>;
  /** Character id → `<quest id>|<period>` → row (`character_quest_done`). */
  readonly done: Map<string, Map<string, MemoryQuestDoneRow>>;
  /** R3: `character.answer`, written with its candle; the character repository of the same store listens. */
  answered?: (characterId: string, answer: CharacterAnswer) => void;
}

export const createMemoryQuestStore = (): MemoryQuestStore => ({
  active: new Map(),
  done: new Map(),
});

/** Key of a done row in the store (= `questKeyOf` of @ronnage/sim). */
export const memoryQuestKey = ({ questId, period }: QuestRowKey): string => `${questId}|${period}`;

/** The marks of `saveState` with `questXp` (only after its version matched). */
export function markMemoryQuestXp(
  store: MemoryQuestStore,
  characterId: string,
  keys: readonly QuestRowKey[],
): void {
  for (const key of keys) {
    const row = store.done.get(characterId)?.get(memoryQuestKey(key));
    if (row) row.xpApplied = true;
  }
}

export interface MemoryQuestRepository extends QuestRepository {
  readonly store: MemoryQuestStore;
  failLoads: boolean;
  failSaves: boolean;
}

const copyOf = (row: ActiveQuestRow): ActiveQuestRow => ({
  questId: row.questId,
  period: row.period,
  stage: row.stage,
  counts: { ...row.counts },
  points: Object.fromEntries(Object.entries(row.points).map(([id, used]) => [id, [...used]])),
  ...(row.hunt ? { hunt: { ...row.hunt } } : {}),
});

export function createMemoryQuestRepository(
  store: MemoryQuestStore = createMemoryQuestStore(),
): MemoryQuestRepository {
  const activeOf = (characterId: string) => {
    let rows = store.active.get(characterId);
    if (!rows) {
      rows = new Map();
      store.active.set(characterId, rows);
    }
    return rows;
  };
  const failure = () => Promise.reject(new Error('database unavailable'));
  const repository: MemoryQuestRepository = {
    store,
    failLoads: false,
    failSaves: false,
    load(characterId, { contractsSince }) {
      if (repository.failLoads) return failure();
      const done = [...(store.done.get(characterId)?.values() ?? [])];
      return Promise.resolve({
        active: [...(store.active.get(characterId)?.values() ?? [])].map(copyOf),
        done: done.filter((row) => row.period === '').map((row) => row.questId),
        contractsDone: done
          .filter((row) => row.period !== '' && row.period >= contractsSince)
          .map(({ questId, period }) => ({ questId, period })),
        unpaid: done
          .filter((row) => !row.xpApplied)
          .map(({ questId, period, xp, sp }) => ({ questId, period, xp, sp })),
      });
    },
    saveActive(characterId, changes: QuestLogChanges) {
      if (repository.failSaves) return failure();
      const rows = activeOf(characterId);
      const finished = store.done.get(characterId);
      for (const { questId, period } of changes.remove ?? []) {
        if (rows.get(questId)?.period === period) rows.delete(questId);
      }
      for (const row of changes.insert ?? []) {
        if (!rows.has(row.questId) && !finished?.has(memoryQuestKey(row))) {
          rows.set(row.questId, copyOf(row));
        }
      }
      for (const row of changes.update ?? []) {
        if (rows.get(row.questId)?.period === row.period) rows.set(row.questId, copyOf(row));
      }
      return Promise.resolve();
    },
    deleteContractsBefore(day) {
      let deleted = 0;
      for (const rows of store.done.values()) {
        for (const [key, row] of rows) {
          if (row.period === '' || row.period >= day || !row.xpApplied) continue;
          rows.delete(key);
          deleted++;
        }
      }
      return Promise.resolve(deleted);
    },
  };
  return repository;
}
