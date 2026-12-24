/**
 * M6.1 (ADR 0051, docs/milestones/M6.1.md §7): the stored quest log of a character (tables
 * `character_quest` and `character_quest_done`, migration 0015).
 *
 * FINAL CONTRACT (designer, step 0). Who writes what:
 * - running quests: `QuestRepository.saveActive` (written behind by the room);
 * - finished ones: ONLY `InventoryRepository.apply` with `quest` (reward, goods, ledger, done row and
 *   the deletion of the running row are one transaction);
 * - `xp_applied`: ONLY `CharacterRepository.saveState` with `questXp`.
 *
 * Every writer locks the `character` row first, so they never deadlock and never overlap.
 */

/** Key of a completion. */
export interface QuestRowKey {
  readonly questId: string;
  /** Contracts: day of acceptance `YYYY-MM-DD`; quests: ''. */
  readonly period: string;
}

/** One running quest. */
export interface ActiveQuestRow extends QuestRowKey {
  readonly stage: number;
  /** Objective id → pieces done. */
  readonly counts: Readonly<Record<string, number>>;
  /** `use` objectives: indices of the used points. */
  readonly points: Readonly<Record<string, readonly number[]>>;
  /** M4.18 rare hunts: objective id → ordinary kills since the mob last came; absent = none. */
  readonly hunt?: Readonly<Record<string, number>>;
}

export interface UnpaidQuestRow extends QuestRowKey {
  readonly xp: number;
  readonly sp: number;
}

/** What a joining character brings (`quests.restore`). */
export interface StoredQuestLog {
  /** By `accepted_at`, then id. */
  readonly active: readonly ActiveQuestRow[];
  /** One-time quests (`period` ''), by `completed_at`, then id. */
  readonly done: readonly string[];
  /** Finished contracts with `period` >= `contractsSince`. */
  readonly contractsDone: readonly QuestRowKey[];
  /** Every done row with `xp_applied` false, whatever its period. */
  readonly unpaid: readonly UnpaidQuestRow[];
}

export const EMPTY_QUEST_LOG: StoredQuestLog = {
  active: [],
  done: [],
  contractsDone: [],
  unpaid: [],
};

/** Written-behind changes of one character; applied in the order remove, insert, update. */
export interface QuestLogChanges {
  /** Abandoned: deletes the row of exactly this period. */
  readonly remove?: readonly QuestRowKey[];
  /** Accepted: does nothing when the quest is running or already done for the same period. */
  readonly insert?: readonly ActiveQuestRow[];
  /** Stage and counters: a plain UPDATE of an existing row, never brings back a finished quest. */
  readonly update?: readonly ActiveQuestRow[];
}

export interface QuestRepository {
  /** Rejects on a database error (the room then keeps the log closed and retries on autosave). */
  load(characterId: string, options: { contractsSince: string }): Promise<StoredQuestLog>;
  /** One transaction that locks the `character` row first; rejects on a database error. */
  saveActive(characterId: string, changes: QuestLogChanges): Promise<void>;
  /**
   * Housekeeping (QUEST_DAILY_RETENTION_DAYS): deletes PAID contract rows with `period` < `day`; returns
   * their number. Rows of one-time quests are never deleted.
   */
  deleteContractsBefore(day: string): Promise<number>;
}

/**
 * `character_quest.progress`: a number, or count and used points of a `use` objective, or (M4.18) the kills of a rare hunt.
 * An older server reads a hunt as „nothing done yet“, which is true for the objective.
 */
export type StoredQuestProgress = Record<
  string,
  number | { n: number; p: number[] } | { h: number }
>;

/** Counters and points as the `progress` column stores them (`{"a": 3, "b": {"n": 2, "p": [0, 3]}}`). */
export function encodeQuestProgress(
  row: Pick<ActiveQuestRow, 'counts' | 'points' | 'hunt'>,
): StoredQuestProgress {
  const stored: StoredQuestProgress = {};
  // First: a finished objective needs its count, not its hunt.
  for (const [id, kills] of Object.entries(row.hunt ?? {}))
    if (kills > 0) stored[id] = { h: kills };
  for (const [id, count] of Object.entries(row.counts)) {
    const points = row.points[id];
    stored[id] = points ? { n: count, p: [...points] } : count;
  }
  return stored;
}

/** The reverse; anything that is not such an object reads as "nothing done yet". */
export function decodeQuestProgress(stored: unknown): {
  counts: Record<string, number>;
  points: Record<string, number[]>;
  hunt?: Record<string, number>;
} {
  const counts: Record<string, number> = {};
  const points: Record<string, number[]> = {};
  const hunt: Record<string, number> = {};
  const isCount = (value: unknown): value is number =>
    typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
  if (typeof stored === 'object' && stored !== null && !Array.isArray(stored)) {
    for (const [id, value] of Object.entries(stored)) {
      if (isCount(value)) {
        counts[id] = value;
      } else if (typeof value === 'object' && value !== null) {
        const { n, p, h } = value as { n?: unknown; p?: unknown; h?: unknown };
        if (isCount(h)) hunt[id] = h;
        if (!isCount(n) || !Array.isArray(p)) continue;
        counts[id] = n;
        points[id] = p.filter((point): point is number => Number.isSafeInteger(point));
      }
    }
  }
  return { counts, points, ...(Object.keys(hunt).length > 0 ? { hunt } : {}) };
}

// --- pure changes of a stored log ------------------------------------------------------------------

/** Key of a completion in the room (= `questKeyOf` of @ronnage/sim, the store of memory-quests.ts). */
export const questRowKey = ({ questId, period }: QuestRowKey): string => `${questId}|${period}`;

const sameKey = (a: QuestRowKey, b: QuestRowKey) =>
  a.questId === b.questId && a.period === b.period;

export const isEmptyChange = (changes: QuestLogChanges): boolean =>
  !changes.remove?.length && !changes.insert?.length && !changes.update?.length;

/**
 * One batch with the effect of `first` and then `second`. Used to coalesce the changes of a character
 * and to put a failed batch back in front of the newer ones.
 */
export function composeQuestChanges(
  first: QuestLogChanges,
  second: QuestLogChanges,
): Required<QuestLogChanges> {
  const remove = [...(first.remove ?? [])];
  let insert = [...(first.insert ?? [])];
  let update = [...(first.update ?? [])];
  for (const key of second.remove ?? []) {
    // The row may have reached the DB in an attempt whose answer got lost: always delete it.
    if (!remove.some((known) => sameKey(known, key))) remove.push(key);
    insert = insert.filter((row) => !sameKey(row, key));
    update = update.filter((row) => !sameKey(row, key));
  }
  for (const row of second.insert ?? []) {
    insert = [...insert.filter((known) => known.questId !== row.questId), row];
    update = update.filter((known) => known.questId !== row.questId);
  }
  for (const row of second.update ?? []) {
    const at = insert.findIndex((known) => known.questId === row.questId);
    if (at >= 0) insert[at] = row;
    // The insert may have been stored by a lost attempt; the update then carries the counters.
    update = [...update.filter((known) => known.questId !== row.questId), row];
  }
  return { remove, insert, update };
}

/**
 * What the DB will hold once `pending` is written: the stored log plus the changes that did not reach
 * it yet. A running row of a finished quest is dropped (read between the two queries of a load).
 */
export function mergeQuestLog(stored: StoredQuestLog, pending: QuestLogChanges): StoredQuestLog {
  const finished = new Set([
    ...stored.done.map((questId) => questRowKey({ questId, period: '' })),
    ...stored.contractsDone.map(questRowKey),
    ...stored.unpaid.map(questRowKey),
  ]);
  const active = new Map(stored.active.map((row) => [row.questId, row]));
  for (const { questId, period } of pending.remove ?? []) {
    if (active.get(questId)?.period === period) active.delete(questId);
  }
  for (const row of pending.insert ?? []) {
    if (!active.has(row.questId)) active.set(row.questId, row);
  }
  for (const row of pending.update ?? []) {
    if (active.get(row.questId)?.period === row.period) active.set(row.questId, row);
  }
  return {
    ...stored,
    active: [...active.values()].filter((row) => !finished.has(questRowKey(row))),
  };
}
