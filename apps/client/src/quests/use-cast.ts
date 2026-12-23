/**
 * M6.1: the channel at a quest object (`quest_use_state`) for the cast bar of M7. Pure, the caller
 * passes the time.
 */
import type { QuestUseStateMessage } from '@ronnage/protocol';
import type { CastBarView } from '../ui/skill-hud';

/** „Přerušeno“ stays this long (ms). */
const INTERRUPTED_MS = 700;
/** A channel this far past its end lost its answer (ms). */
const STALE_MS = 1_500;

export class QuestUseCast {
  private cast: { label: string; endsAtMs: number; castMs: number } | null = null;
  private brokenAtMs: number | null = null;

  apply(message: QuestUseStateMessage, label: string, nowMs: number): void {
    if (message.objectId !== null) {
      this.cast = { label, endsAtMs: nowMs + message.remainingMs, castMs: message.castMs };
      this.brokenAtMs = null;
      return;
    }
    const interrupted = this.cast !== null && message.reason !== 'done';
    this.cast = null;
    this.brokenAtMs = interrupted ? nowMs : null;
  }

  reset(): void {
    this.cast = null;
    this.brokenAtMs = null;
  }

  viewAt(nowMs: number): CastBarView | null {
    if (this.cast) {
      const { label, endsAtMs, castMs } = this.cast;
      const remainingMs = Math.max(0, endsAtMs - nowMs);
      if (nowMs - endsAtMs > STALE_MS) return null;
      return {
        skillId: '',
        label,
        fraction: castMs > 0 ? Math.min(1, 1 - remainingMs / castMs) : 1,
        remainingMs,
        interrupted: false,
      };
    }
    if (this.brokenAtMs === null || nowMs - this.brokenAtMs > INTERRUPTED_MS) return null;
    return { skillId: '', label: '', fraction: 1, remainingMs: 0, interrupted: true };
  }
}
