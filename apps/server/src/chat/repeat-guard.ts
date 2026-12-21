/** Sweep for idle accounts every this many checks (no timers). */
const PRUNE_EVERY = 256;

/**
 * Repeated-message detection (docs/milestones/M4.7.md §6.1 step 4): per account the spam keys
 * (`chatSpamKey`) of the ACCEPTED messages of the last `windowMs`. A key already accepted
 * `maxSame` times inside the window is refused. Pure: the caller passes the time.
 */
export class RepeatGuard {
  private readonly seen = new Map<string, Array<{ key: string; atMs: number }>>();
  private checks = 0;

  constructor(
    private readonly windowMs: number,
    private readonly maxSame: number,
  ) {}

  /** True when the key may be sent now (it does not record anything). */
  allows(accountId: string, key: string, nowMs: number): boolean {
    if (++this.checks % PRUNE_EVERY === 0) this.prune(nowMs);
    const entries = this.live(accountId, nowMs);
    return entries.filter((entry) => entry.key === key).length < this.maxSame;
  }

  /** Records an accepted message. */
  record(accountId: string, key: string, nowMs: number): void {
    const entries = this.live(accountId, nowMs);
    entries.push({ key, atMs: nowMs });
    this.seen.set(accountId, entries);
  }

  /** Accounts with remembered keys (tests: pruning). */
  get size(): number {
    return this.seen.size;
  }

  prune(nowMs: number): void {
    for (const accountId of [...this.seen.keys()]) {
      if (this.live(accountId, nowMs).length === 0) this.seen.delete(accountId);
    }
  }

  /** Entries of the account still inside the window (expired ones are dropped). */
  private live(accountId: string, nowMs: number): Array<{ key: string; atMs: number }> {
    const entries = this.seen.get(accountId);
    if (!entries) return [];
    const cutoff = nowMs - this.windowMs;
    const kept = entries.filter((entry) => entry.atMs > cutoff);
    if (kept.length === 0) this.seen.delete(accountId);
    else if (kept.length !== entries.length) this.seen.set(accountId, kept);
    return kept;
  }
}
