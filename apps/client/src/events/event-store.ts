/**
 * M5.1 events lite on the client (docs/milestones/M5.1.md §8, docs/modules/client-events.md): the
 * latest `event_state` per kind (invasion, chain, XP boost), the aftermaths, the own contribution (`event_progress`) and
 * the last reward (`event_reward`). Pure, no DOM; the banner, the XP badge and the reward toast
 * read it.
 *
 * Time: every state keeps the client time it was received at; a countdown runs from that moment
 * plus the server's `remainingMs` (skew-proof, like the P1.2 maintenance banner). `endsAt` (server
 * clock) is never compared with the client clock. The client never computes shares or rewards.
 */
import type {
  EventAftermathMessage,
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
  /** R2.3: an aftermath of a chain began (or its time was corrected), null = it is over. */
  | { type: 'aftermath'; chainId: string; aftermath: AftermathEntry | null }
  | { type: 'reset' };

/** R2.3: an aftermath that lasts and the client time (epoch ms) at which it ends. */
export interface AftermathEntry {
  readonly chainId: string;
  /** Its id in the `EventChainGuide`. */
  readonly id: string;
  readonly nameKey: string;
  readonly untilMs: number;
}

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
  /** By event id: a character may have a part in an invasion and in a chain at once. */
  private readonly ownProgress = new Map<string, EventProgressMessage>();
  private readonly lasting = new Map<string, AftermathEntry>();
  private latestReward: EventRewardMessage | null = null;
  private readonly listeners = new Set<(change: EventStoreChange) => void>();

  /** The active invasion (null when none or `ended`). */
  get invasion(): EventEntry | null {
    const entry = this.entries.get('invasion') ?? null;
    return isActive(entry) ? entry : null;
  }

  /** R2.3: the step of a chain that is announced, runs or shows its result (null when none). */
  get chain(): EventEntry | null {
    const entry = this.entries.get('chain') ?? null;
    return isActive(entry) ? entry : null;
  }

  /** R2.3: the aftermaths that last, one per chain at most. */
  get aftermaths(): readonly AftermathEntry[] {
    return [...this.lasting.values()];
  }

  /** The active XP boost (null when none, `ended` or factor ≤ 1). */
  get xpBoost(): EventEntry | null {
    const entry = this.entries.get('xp_boost') ?? null;
    if (!isActive(entry)) return null;
    return (entry.state.xpFactor ?? 1) > 1 ? entry : null;
  }

  /** Own contribution to the current invasion (null when none, or of another event). */
  get progress(): EventProgressMessage | null {
    return this.progressOf(this.invasion);
  }

  /** R2.3: own contribution to the current step of a chain. */
  get chainProgress(): EventProgressMessage | null {
    return this.progressOf(this.chain);
  }

  private progressOf(entry: EventEntry | null): EventProgressMessage | null {
    return (entry && this.ownProgress.get(entry.state.id)) ?? null;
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
    if (state.kind !== 'xp_boost') {
      // A new run (another event, the next step of a chain or a fresh announcement) starts from zero contribution.
      const newRun =
        state.phase === 'announced' ||
        state.phase === 'ended' ||
        (previous !== null && previous.state.id !== state.id);
      const known = newRun
        ? [state.id, previous?.state.id ?? state.id].filter((id) => this.ownProgress.delete(id))
        : [];
      if (known.length > 0) this.emit({ type: 'progress', progress: null });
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
    this.ownProgress.set(progress.id, progress);
    this.emit({ type: 'progress', progress });
  }

  /** R2.3: a validated `event_aftermath` arrived at `receivedAtMs` (client clock). */
  applyAftermath(message: EventAftermathMessage, receivedAtMs: number): void {
    const { id: chainId, aftermath: id, nameKey = '', remainingMs = 0 } = message;
    const entry =
      id === null ? null : { chainId, id, nameKey, untilMs: receivedAtMs + remainingMs };
    if (entry) this.lasting.set(chainId, entry);
    else if (!this.lasting.delete(chainId)) return;
    this.emit({ type: 'aftermath', chainId, aftermath: entry });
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
    const had = this.entries.size + this.ownProgress.size + this.lasting.size > 0;
    this.entries.clear();
    this.ownProgress.clear();
    this.lasting.clear();
    this.latestReward = null;
    if (had) this.emit({ type: 'reset' });
  }

  /**
   * R2.3: another `self` in the same room: the connection was gone for a moment and what the server said meanwhile is lost. It says
   * again everything that goes on and not all of what is over (never of a raid or the XP boost), so all of it is forgotten first.
   * Whatever ended meanwhile is gone without a word; an `ended` that follows finds nothing any more.
   */
  sameRoomAgain(): void {
    for (const [kind, previous] of [...this.entries]) {
      this.entries.delete(kind);
      if (this.ownProgress.delete(previous.state.id))
        this.emit({ type: 'progress', progress: null });
      this.emit({ type: 'state', kind, entry: null, previous });
    }
    for (const chainId of [...this.lasting.keys()]) {
      this.lasting.delete(chainId);
      this.emit({ type: 'aftermath', chainId, aftermath: null });
    }
  }

  subscribe(listener: (change: EventStoreChange) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(change: EventStoreChange): void {
    for (const listener of this.listeners) listener(change);
  }
}
