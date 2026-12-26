/**
 * M6.1 (ADR 0051, docs/milestones/M6.1.md §7.3 rule 1): which completions have their XP inside a
 * level/XP/SP triple. The room holds one set per character wherever it holds such a triple: on the
 * binding of the live entity, in `RecentLeave`, and again on the binding that spawns from it (the
 * SAME object, so a leave save that finishes late still marks the key as saved). It is dropped only
 * together with the numbers.
 *
 * R3 (docs/milestones/R3.md §4.4): the answer of the character is one more thing of that kind. Its rank belongs to the skill points it cost, so
 * it goes with them into the same save, comes back with them after a quick return, and the room need not know of it.
 */
import { questRowKey, type QuestRowKey } from '../characters/quests';
import type { StoredAnswer } from '../characters/types';

/** What a snapshot has to write together with level, XP and SP: a paid completion, or the answer. */
export type ProgressMark = QuestRowKey | StoredAnswer;

export const isAnswerMark = (mark: ProgressMark): mark is StoredAnswer => 'answer' in mark;

export class QuestXpMarks {
  private readonly keys = new Map<string, { readonly key: QuestRowKey; saved: boolean }>();
  private answered: { readonly mark: StoredAnswer; saved: boolean } | null = null;

  /** The XP of this completion went into the level just now. */
  add({ questId, period }: QuestRowKey): void {
    const id = questRowKey({ questId, period });
    if (!this.keys.has(id)) this.keys.set(id, { key: { questId, period }, saved: false });
  }

  has(key: QuestRowKey): boolean {
    return this.keys.has(questRowKey(key));
  }

  /** R3: the character has answered or learned a button just now; the points it cost are gone from its SP in the same step. */
  setAnswer({ answer, rank }: StoredAnswer): void {
    this.answered = { mark: { answer, rank }, saved: false };
  }

  /** R3: what `setAnswer` said last, also once it is stored; null = the answer the record was loaded with still counts. */
  get answer(): StoredAnswer | null {
    return this.answered?.mark ?? null;
  }

  /** Not confirmed as stored: they go into the next save (marking a row twice is harmless). */
  unsaved(): ProgressMark[] {
    const rows: ProgressMark[] = [...this.keys.values()]
      .filter((mark) => !mark.saved)
      .map((mark) => mark.key);
    return this.answered && !this.answered.saved ? [...rows, this.answered.mark] : rows;
  }

  /** A save that carried these marks committed. An answer that changed meanwhile still waits for its own. */
  confirm(marks: readonly ProgressMark[]): void {
    for (const mark of marks) {
      if (isAnswerMark(mark)) {
        if (this.answered?.mark === mark) this.answered.saved = true;
        continue;
      }
      const row = this.keys.get(questRowKey(mark));
      if (row) row.saved = true;
    }
  }
}
