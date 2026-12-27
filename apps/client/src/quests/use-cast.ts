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
  private cast: { objectId: string; label: string; endsAtMs: number; castMs: number } | null = null;
  private brokenAtMs: number | null = null;
  private readonly names = new Map<string, () => string>();

  /** P1: the word in the bar for an object that belongs to no quest (the find of the ebb). */
  name(objectId: string, label: () => string): void {
    this.names.set(objectId, label);
  }

  /** P1: the object the own character works at now, null = none. */
  objectAt(nowMs: number): string | null {
    return this.cast && nowMs - this.cast.endsAtMs <= STALE_MS ? this.cast.objectId : null;
  }

  apply(message: QuestUseStateMessage, label: string, nowMs: number): void {
    if (message.objectId !== null) {
      const { castMs, objectId, remainingMs } = message;
      const named = label || (this.names.get(objectId)?.() ?? '');
      this.cast = { objectId, label: named, endsAtMs: nowMs + remainingMs, castMs };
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
