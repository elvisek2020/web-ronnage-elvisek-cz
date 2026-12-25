/**
 * M4.8 (docs/milestones/M4.8.md §7.1, review fix correctness-1): client side of the `attack`
 * intent. Since M4.8 the primary (left) button attacks, so fast clicking is normal play; the server
 * allows 5 `attack`/s (token bucket) and silently drops the rest (`rate_limited` is non-fatal),
 * which could leave the selected target and the server's auto-attack target apart after a quick
 * switch. This sender:
 *
 * - caps `attack` sends at `ATTACK_SENDS_PER_SECOND` (below the server limit) with one pending
 *   slot where the latest clicked target wins (a target switch is never lost, only delayed);
 * - skips a click on the target the server is already auto-attacking (confirmed by `auto_attack`)
 *   when nothing newer went out since: the server would only re-plan the same approach.
 *
 * Every own movement intent (`move_to`, `stop`, a new `steer`, clearing the target, sitting down)
 * may end the auto-attack on the server, so `superseded` forgets the confirmation and drops the
 * pending attack (the newer intent wins, like `Throttle.clear` for ground clicks). Pure: time is
 * passed in.
 */
import { Throttle } from './pointer';

/** Client cap below the server's `attack` rate limit (5/s, CLIENT_MESSAGE_RATE_LIMITS). */
export const ATTACK_SENDS_PER_SECOND = 4;

export class AttackIntentSender {
  private readonly throttle = new Throttle<number>(ATTACK_SENDS_PER_SECOND);
  /** Target of the pending (throttled) attack, null when none. */
  private pendingId: number | null = null;
  /** Target of the last `attack` that went out with no own movement intent after it. */
  private lastSentId: number | null = null;
  /** Target of the running server auto-attack (`auto_attack.target`; null = none or unknown). */
  private confirmedId: number | null = null;

  /**
   * The player asked to attack `id` at `nowMs`. Returns the id to send at once, or null: skipped
   * (already attacking it) or throttled (then `due` returns the latest pending id later).
   */
  offer(id: number, nowMs: number): number | null {
    if (id === this.lastSentId && id === this.confirmedId) {
      // Already auto-attacking it: a pending switch to another target is cancelled too (the
      // latest click wins).
      this.clearPending();
      return null;
    }
    const now = this.throttle.offer(id, nowMs);
    this.pendingId = now === null ? id : null;
    return now;
  }

  /** The pending target if its time has come (it then counts as offered for sending), else null. */
  due(nowMs: number): number | null {
    const id = this.throttle.due(nowMs);
    if (id !== null) this.pendingId = null;
    return id;
  }

  /** Milliseconds until the pending attack is due; null when nothing is pending. */
  nextDueInMs(nowMs: number): number | null {
    return this.throttle.nextDueInMs(nowMs);
  }

  /** An `attack {entityId: id}` went out. */
  markSent(id: number): void {
    this.lastSentId = id;
    // A switch waits for the server's `auto_attack` of the new target (none for the same one).
    if (this.confirmedId !== id) this.confirmedId = null;
  }

  /** `auto_attack {target}` from the server. */
  autoAttack(target: number | null): void {
    this.confirmedId = target;
  }

  /** An own intent that may end the auto-attack went out: forget it and drop the pending attack. */
  superseded(): void {
    this.lastSentId = null;
    this.confirmedId = null;
    this.clearPending();
  }

  /** New room, death or leaving the world: nothing is known about the server side. */
  reset(): void {
    this.superseded();
  }

  get pending(): number | null {
    return this.pendingId;
  }

  /** An attack was sent or is running, and no own movement intent came after it. */
  get attacking(): boolean {
    return this.lastSentId !== null || this.confirmedId !== null || this.pendingId !== null;
  }

  /** The server attacks for the character now. */
  get running(): boolean {
    return this.confirmedId !== null;
  }

  private clearPending(): void {
    this.pendingId = null;
    this.throttle.clear();
  }
}

/** The sender with a clock of its own: a waiting attack goes to `send` as soon as its time has come. */
export class TimedAttackSender extends AttackIntentSender {
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly send: (id: number) => void) {
    super();
  }

  /** After every `offer`. */
  schedule(): void {
    if (this.timer) return;
    const wait = this.nextDueInMs(performance.now());
    if (wait === null) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      const id = this.due(performance.now());
      if (id !== null) this.send(id);
      this.schedule();
    }, wait);
  }

  override reset(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    super.reset();
  }
}
