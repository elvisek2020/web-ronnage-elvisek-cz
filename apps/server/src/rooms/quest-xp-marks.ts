/**
 * M6.1 (ADR 0051, docs/milestones/M6.1.md §7.3 rule 1): which completions have their XP inside a
 * level/XP/SP triple. The room holds one set per character wherever it holds such a triple: on the
 * binding of the live entity, in `RecentLeave`, and again on the binding that spawns from it (the
 * SAME object, so a leave save that finishes late still marks the key as saved). It is dropped only
 * together with the numbers.
 */
import { questRowKey, type QuestRowKey } from '../characters/quests';

export class QuestXpMarks {
  private readonly keys = new Map<string, { readonly key: QuestRowKey; saved: boolean }>();

  /** The XP of this completion went into the level just now. */
  add({ questId, period }: QuestRowKey): void {
    const id = questRowKey({ questId, period });
    if (!this.keys.has(id)) this.keys.set(id, { key: { questId, period }, saved: false });
  }

  has(key: QuestRowKey): boolean {
    return this.keys.has(questRowKey(key));
  }

  /** Not confirmed as stored: they go into the next save (marking a row twice is harmless). */
  unsaved(): QuestRowKey[] {
    return [...this.keys.values()].filter((mark) => !mark.saved).map((mark) => mark.key);
  }

  /** A save that carried these keys committed. */
  confirm(keys: readonly QuestRowKey[]): void {
    for (const key of keys) {
      const mark = this.keys.get(questRowKey(key));
      if (mark) mark.saved = true;
    }
  }
}
