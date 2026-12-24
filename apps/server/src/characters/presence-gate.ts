/**
 * M4.11 (ADR 0042, docs/milestones/M4.11.md §8.3): race-free character deletion against the zone.
 *
 * Process-local like `CharacterSaveBarrier` (one server process hosts the zone room and the HTTP
 * API, ADR 0006 §7). `DELETE /api/characters/:id` asks the gate synchronously while it holds the DB
 * row locks: a character present in the zone (playing, lingering after a combat logout, waiting for
 * a reconnect, despawn still in flight) cannot be deleted (409 `character_online`); otherwise the
 * gate marks it "deleting" in the same synchronous step, and the zone refuses joins of a deleting or
 * deleted character with 4005 (`onAuth` and again in `onJoin`). Node runs the room and the HTTP
 * handler on one thread, so a join either bound its character first (the presence check sees it)
 * or comes after the mark (refused).
 */

/** What the gate asks the zone (`ZoneRoom`). */
export interface CharacterPresenceSource {
  isCharacterPresent(characterId: string): boolean;
  /** Epoch ms at which the connection that plays the character came in; null = not in the zone. */
  enteredAtMs(characterId: string): number | null;
}

export class CharacterDeletionGate {
  private source: (() => CharacterPresenceSource | null) | null = null;
  /** Deletions in flight per character (counted: the DB lock may hand over before `finish`). */
  private readonly deleting = new Map<string, number>();
  /** Committed deletions of this process -> epoch ms right after the commit (tiny tombstones). */
  private readonly deletedAtMs = new Map<string, number>();

  constructor(private readonly now: () => number = Date.now) {}

  /**
   * The zone registry (`() => registry.room`); a null room means nobody is present. A later call
   * replaces the source (tests).
   */
  attach(source: () => CharacterPresenceSource | null): void {
    this.source = source;
  }

  /** Whether the zone currently holds the character (binding or despawn in flight). */
  isPresent(characterId: string): boolean {
    return this.source?.()?.isCharacterPresent(characterId) ?? false;
  }

  /** When the character in the zone was entered (its first save may be up to an autosave away). */
  enteredAtMs(characterId: string): number | null {
    return this.source?.()?.enteredAtMs(characterId) ?? null;
  }

  /**
   * Synchronous. Null when the character is present (→ 409); otherwise marks it "deleting" and
   * returns `finish(committed)`: committed → the time is kept for `isDeletedSince`, not committed →
   * the mark is removed. `finish` is idempotent.
   */
  tryBeginDelete(characterId: string): ((committed: boolean) => void) | null {
    if (this.isPresent(characterId)) return null;
    this.deleting.set(characterId, (this.deleting.get(characterId) ?? 0) + 1);
    let finished = false;
    return (committed) => {
      if (finished) return;
      finished = true;
      const remaining = (this.deleting.get(characterId) ?? 1) - 1;
      if (remaining > 0) this.deleting.set(characterId, remaining);
      else this.deleting.delete(characterId);
      if (committed) this.deletedAtMs.set(characterId, this.now());
    };
  }

  /**
   * Whether a join that read the character from the DB at `readAtMs` or later must be refused
   * (4005): a deletion is running, or one committed at or after that read. A later read sees
   * `deleted_at` itself, so a character the operator restored (ADR 0042 §9) can enter again
   * without a server restart.
   */
  isDeletedSince(characterId: string, readAtMs: number): boolean {
    if (this.deleting.has(characterId)) return true;
    const deletedAt = this.deletedAtMs.get(characterId);
    return deletedAt !== undefined && deletedAt >= readAtMs;
  }
}
