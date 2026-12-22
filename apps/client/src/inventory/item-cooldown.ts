/**
 * M4.10 (docs/milestones/M4.10.md §8.3, ADR 0036): the client's view of the shared item use
 * cooldown (`balance.inventory.use_cooldown_s`, `ItemCatalog.useCooldownS`) for the item slots of
 * the action bar. Presentation only – the server decides every `item_use`:
 * - a committed use (`inventory_delta {reason: 'use'}`) starts the full cooldown;
 * - a refused use (`inventory_rejected {action: 'use', reason: 'cooldown', params.seconds}`)
 *   corrects the remaining time to the server's whole seconds;
 * - every `self` (spawn, takeover, reconnection) forgets it (documented gap: a cooldown running
 *   across a reconnection is learned again at the next use or refusal).
 * Times are monotonic ms (`performance.now()`), passed in by the caller. Pure, no timers.
 */
import type { InventoryDeltaMessage, InventoryRejectedMessage } from '@ronnage/protocol';
import type { Timer } from '../skills/skill-state';

export class ItemCooldown {
  private endsAtMs: number | null = null;
  private totalMs = 0;

  constructor(private readonly useCooldownS: number) {}

  /** The running cooldown at `nowMs`, null when ready. */
  at(nowMs: number): Timer | null {
    if (this.endsAtMs === null) return null;
    const remainingMs = this.endsAtMs - nowMs;
    if (remainingMs <= 0) {
      this.endsAtMs = null;
      return null;
    }
    return { remainingMs, totalMs: this.totalMs };
  }

  /** A committed delta: `use` starts the full cooldown. */
  onDelta(message: Pick<InventoryDeltaMessage, 'reason'>, nowMs: number): void {
    if (message.reason !== 'use' || !(this.useCooldownS > 0)) return;
    this.start(this.useCooldownS * 1000, this.useCooldownS * 1000, nowMs);
  }

  /** A refused use: `cooldown` with `params.seconds` sets the remaining time. */
  onRejected(
    message: Pick<InventoryRejectedMessage, 'action' | 'reason' | 'params'>,
    nowMs: number,
  ): void {
    if (message.action !== 'use' || message.reason !== 'cooldown') return;
    const seconds = message.params?.seconds;
    if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) return;
    const remainingMs = seconds * 1000;
    this.start(remainingMs, Math.max(remainingMs, this.useCooldownS * 1000), nowMs);
  }

  /** `self` (spawn, takeover, reconnection) or a new room: forget it. */
  reset(): void {
    this.endsAtMs = null;
    this.totalMs = 0;
  }

  private start(remainingMs: number, totalMs: number, nowMs: number): void {
    this.endsAtMs = nowMs + remainingMs;
    this.totalMs = totalMs;
  }
}
