/**
 * M6.1 (ADR 0051, docs/milestones/M6.1.md §7.4): the written-behind side of the quest log. Keeps the
 * changes of each character until the DB confirmed them and decides when they go out:
 *
 * - `flush` (accept, stage change, abandon, leave, linger) runs in the character's transaction chain
 *   (`ZoneInventory.runExclusive`), so it lands before a hand-in requested later;
 * - `writeCounters` (every few seconds) goes out next to the chain and is skipped while the chain is
 *   busy, so a slow write of counters never delays a pickup, a purchase or a hand-in.
 *
 * Writes of one character never overlap (an older one could land last and set counters back). A failed
 * batch is put back in front of the newer changes and retried by the next write; it is kept after the
 * character left and tried once more by the drain (`finish`). Never rejects.
 */
import {
  composeQuestChanges,
  isEmptyChange,
  type QuestLogChanges,
  type QuestRepository,
} from '../characters/quests';

export interface QuestWritesDeps {
  readonly repository: Pick<QuestRepository, 'saveActive'>;
  /** The transaction chain of the character (`ZoneInventory`). */
  readonly chain: {
    runExclusive<T>(characterId: string, task: () => Promise<T>): Promise<T>;
    isBusy(characterId: string): boolean;
  };
  readonly onError: (characterId: string, error: unknown) => void;
  /** Wall clock. */
  readonly now: () => number;
}

/** How long a finished write is remembered (`writtenSince`): far longer than any join takes. */
const WRITTEN_KEPT_MS = 5 * 60_000;

const NOTHING: QuestLogChanges = {};

export class QuestWrites {
  /** Changes the DB does not have yet, without the batch being written. */
  private readonly waiting = new Map<string, QuestLogChanges>();
  /** The running write of a character and what it carries. */
  private readonly running = new Map<string, { batch: QuestLogChanges; done: Promise<void> }>();
  /** When the last write of a character reached the DB. */
  private readonly written = new Map<string, number>();
  /** Every flush and write that has not settled (drain, shutdown). */
  private readonly tasks = new Set<Promise<unknown>>();

  constructor(private readonly deps: QuestWritesDeps) {}

  add(characterId: string, changes: QuestLogChanges): void {
    if (isEmptyChange(changes)) return;
    this.waiting.set(
      characterId,
      composeQuestChanges(this.waiting.get(characterId) ?? NOTHING, changes),
    );
  }

  /** Forgets the stage and counters of a finished quest (its transaction deleted the row). */
  finished(characterId: string, questId: string): void {
    const changes = this.waiting.get(characterId);
    if (!changes) return;
    const others = <T extends { questId: string }>(rows: readonly T[] = []) =>
      rows.filter((row) => row.questId !== questId);
    const rest = { ...changes, insert: others(changes.insert), update: others(changes.update) };
    if (isEmptyChange(rest)) this.waiting.delete(characterId);
    else this.waiting.set(characterId, rest);
  }

  /** What the DB may not have yet, for a log read from it. */
  pendingOf(characterId: string): QuestLogChanges {
    const running = this.running.get(characterId)?.batch ?? NOTHING;
    return composeQuestChanges(running, this.waiting.get(characterId) ?? NOTHING);
  }

  /** Whether a write of the character finished at or after `sinceMs`: rows read then may be older. */
  writtenSince(characterId: string, sinceMs: number): boolean {
    return (this.written.get(characterId) ?? -Infinity) >= sinceMs;
  }

  /** Characters with changes that are not being written. */
  dirty(): string[] {
    return [...this.waiting.keys()];
  }

  /** Writes everything that waits, inside the character's transaction chain. */
  flush(characterId: string): void {
    if (!this.waiting.has(characterId)) return;
    this.track(this.deps.chain.runExclusive(characterId, () => this.write(characterId)));
  }

  /** Writes what waits outside the chain; false = skipped (kept), the character's DB is busy. */
  writeCounters(characterId: string): boolean {
    if (this.running.has(characterId) || this.deps.chain.isBusy(characterId)) return false;
    this.track(this.write(characterId));
    return true;
  }

  /**
   * One write after the running one. Called from inside the chain it must not use the chain again.
   * Resolves when the changes known at the start settled.
   */
  async write(characterId: string): Promise<void> {
    while (this.running.has(characterId)) await this.running.get(characterId)?.done;
    const batch = this.waiting.get(characterId);
    if (!batch) return;
    this.waiting.delete(characterId);
    const done = this.save(characterId, batch).finally(() => this.running.delete(characterId));
    this.running.set(characterId, { batch, done });
    await done;
  }

  /** Resolves once nothing runs any more. */
  async settled(): Promise<void> {
    while (this.tasks.size > 0) await Promise.allSettled([...this.tasks]);
  }

  /**
   * Drain and shutdown: waits for the running writes and tries once more what failed earlier (its
   * character may be long gone). Returns the characters whose changes the DB still does not have.
   */
  async finish(): Promise<string[]> {
    await this.settled();
    for (const characterId of this.dirty()) this.flush(characterId);
    await this.settled();
    return this.dirty();
  }

  private async save(characterId: string, batch: QuestLogChanges): Promise<void> {
    try {
      await this.deps.repository.saveActive(characterId, batch);
      this.remember(characterId);
    } catch (error) {
      const newer = this.waiting.get(characterId) ?? NOTHING;
      this.waiting.set(characterId, composeQuestChanges(batch, newer));
      this.deps.onError(characterId, error);
    }
  }

  private remember(characterId: string): void {
    const nowMs = this.deps.now();
    // Oldest first: the entry moves to the end.
    this.written.delete(characterId);
    this.written.set(characterId, nowMs);
    for (const [id, atMs] of this.written) {
      if (nowMs - atMs <= WRITTEN_KEPT_MS) break;
      this.written.delete(id);
    }
  }

  private track(task: Promise<unknown>): void {
    const settled = task.catch(() => {}).finally(() => this.tasks.delete(settled));
    this.tasks.add(settled);
  }
}
