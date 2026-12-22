/**
 * M5.1 events lite on the client (docs/milestones/M5.1.md §8, docs/modules/client-events.md): the
 * latest `event_state` per kind (invasion, XP boost), the own contribution (`event_progress`) and
 * the last reward (`event_reward`). Pure, no DOM; the banner, the XP badge and the reward toast
 * read it.
 *
 * Time: every state keeps the client time it was received at; a countdown runs from that moment
 * plus the server's `remainingMs` (skew-proof, like the P1.2 maintenance banner). `endsAt` (server
 * clock) is never compared with the client clock. The client never computes shares or rewards.
 */
import type {
  EventKind,
  EventProgressMessage,
  EventRewardMessage,
  EventStateMessage,
} from '@ronnage/protocol';

/** One received `event_state` and the client time (epoch ms) it arrived at. */
export interface EventEntry {
  readonly state: EventStateMessage;
  readonly receivedAtMs: number;
}

/** What changed in one store update (listeners get it). */
export type EventStoreChange =
  | { type: 'state'; kind: EventKind; entry: EventEntry | null; previous: EventEntry | null }
  | { type: 'progress'; progress: EventProgressMessage | null }
  | { type: 'reward'; reward: EventRewardMessage }
  | { type: 'reset' };

/**
 * Client deadline of an entry (receipt time + `remainingMs`), or null when the server sent no
 * remaining time (open-ended manual boost, result display).
 */
export function deadlineOf(entry: EventEntry | null): number | null {
  if (!entry || entry.state.remainingMs === undefined) return null;
  return entry.receivedAtMs + entry.state.remainingMs;
}

/** Milliseconds left at `nowMs` (never negative), or null without a deadline. */
export function remainingOf(entry: EventEntry | null, nowMs: number): number | null {
  const deadline = deadlineOf(entry);
  return deadline === null ? null : Math.max(0, deadline - nowMs);
}

/** True while the entry should be shown (anything but `ended`). */
export function isActive(entry: EventEntry | null): entry is EventEntry {
  return entry !== null && entry.state.phase !== 'ended';
}

export class EventStore {
  private readonly entries = new Map<EventKind, EventEntry>();
  private ownProgress: EventProgressMessage | null = null;
  private latestReward: EventRewardMessage | null = null;
  private readonly listeners = new Set<(change: EventStoreChange) => void>();

  /** The active invasion (null when none or `ended`). */
  get invasion(): EventEntry | null {
    const entry = this.entries.get('invasion') ?? null;
    return isActive(entry) ? entry : null;
  }

  /** The active XP boost (null when none, `ended` or factor ≤ 1). */
  get xpBoost(): EventEntry | null {
    const entry = this.entries.get('xp_boost') ?? null;
    if (!isActive(entry)) return null;
    return (entry.state.xpFactor ?? 1) > 1 ? entry : null;
  }

  /** Own contribution to the current invasion (null when none, or of another event). */
  get progress(): EventProgressMessage | null {
    const invasion = this.invasion;
    if (!invasion || !this.ownProgress || this.ownProgress.id !== invasion.state.id) return null;
    return this.ownProgress;
  }

  get lastReward(): EventRewardMessage | null {
    return this.latestReward;
  }

  /** A validated `event_state` arrived at `receivedAtMs` (client clock). */
  applyState(state: EventStateMessage, receivedAtMs: number): void {
    const previous = this.entries.get(state.kind) ?? null;
    const entry: EventEntry = { state, receivedAtMs };
    if (state.phase === 'ended') this.entries.delete(state.kind);
    else this.entries.set(state.kind, entry);
    if (state.kind === 'invasion') {
      // A new run (another event or a fresh announcement) starts from zero contribution.
      const newRun =
        state.phase === 'announced' ||
        state.phase === 'ended' ||
        (previous !== null && previous.state.id !== state.id);
      if (newRun && this.ownProgress) {
        this.ownProgress = null;
        this.emit({ type: 'progress', progress: null });
      }
    }
    this.emit({
      type: 'state',
      kind: state.kind,
      entry: state.phase === 'ended' ? null : entry,
      previous,
    });
  }

  /** A validated `event_progress` (own contribution). */
  applyProgress(progress: EventProgressMessage): void {
    this.ownProgress = progress;
    this.emit({ type: 'progress', progress });
  }

  /** A validated `event_reward` (the server sends it once per character and run). */
  applyReward(reward: EventRewardMessage): void {
    this.latestReward = reward;
    this.emit({ type: 'reward', reward });
  }

  /**
   * A new room (rejoin, takeover, server restart) or leaving the world: forget everything; the
   * server sends the active events again right after `self`.
   */
  reset(): void {
    const had = this.entries.size > 0 || this.ownProgress !== null;
    this.entries.clear();
    this.ownProgress = null;
    this.latestReward = null;
    if (had) this.emit({ type: 'reset' });
  }

  subscribe(listener: (change: EventStoreChange) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(change: EventStoreChange): void {
    for (const listener of this.listeners) listener(change);
  }
}
