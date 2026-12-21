/**
 * M4.2 §7.2 (finding 7): lets `GET /api/characters` wait for the final save of a character that is
 * leaving the world, so the character list right after "Opustit svět" shows the saved level.
 *
 * The zone room holds the account from the moment it decides to despawn a character for a leave
 * (or shutdown) until that leave save has settled (ok or failed), or the despawn failed or was
 * skipped. The HTTP route awaits `waitFor` with a short timeout before listing. Process-local
 * (one server process hosts the zone room and the HTTP API, ADR 0006 §7).
 */
export class CharacterSaveBarrier {
  /** Open holds per account. */
  private readonly holds = new Map<string, number>();
  /** Waiters per account, resolved when its last hold is released. */
  private readonly waiters = new Map<string, Set<() => void>>();

  /**
   * Starts a hold for the account. The returned release is idempotent (a second call does
   * nothing); holds are counted, so the account is free only when every hold was released.
   */
  hold(accountId: string): () => void {
    this.holds.set(accountId, (this.holds.get(accountId) ?? 0) + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.release(accountId);
    };
  }

  /** Number of open holds of the account (tests, diagnostics). */
  holdsOf(accountId: string): number {
    return this.holds.get(accountId) ?? 0;
  }

  /**
   * Resolves once the account has no holds, or after `timeoutMs` (a stuck save must not hang the
   * request; the list is then possibly stale, as before M4.2). Never rejects.
   */
  waitFor(accountId: string, timeoutMs: number): Promise<void> {
    if (this.holdsOf(accountId) === 0) return Promise.resolve();
    return new Promise<void>((resolve) => {
      let waiters = this.waiters.get(accountId);
      if (!waiters) {
        waiters = new Set();
        this.waiters.set(accountId, waiters);
      }
      const set = waiters;
      const done = () => {
        clearTimeout(timer);
        set.delete(done);
        if (set.size === 0 && this.waiters.get(accountId) === set) this.waiters.delete(accountId);
        resolve();
      };
      const timer = setTimeout(done, Math.max(0, timeoutMs));
      set.add(done);
    });
  }

  private release(accountId: string): void {
    const remaining = (this.holds.get(accountId) ?? 0) - 1;
    if (remaining > 0) {
      this.holds.set(accountId, remaining);
      return;
    }
    this.holds.delete(accountId);
    const waiters = this.waiters.get(accountId);
    if (!waiters) return;
    for (const done of [...waiters]) done();
  }
}
