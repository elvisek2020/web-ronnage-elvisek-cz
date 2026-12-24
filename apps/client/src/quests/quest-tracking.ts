/**
 * M6.1 (docs/milestones/M6.1.md §9.1, D9): which quests the tracker shows, kept per character in the
 * browser (`ronnage.quests.v1.<characterId>`). At most `MAX_TRACKED`, in the order they came; `picked` is the one
 * the player clicked. What is shown first (and what the maps point at) decides `trackedOrder`. Broken
 * data counts as nothing stored; without a storage it lives in memory.
 */
export const MAX_TRACKED = 7;
const VERSION = 1;
export const trackingKey = (characterId: string): string => `ronnage.quests.v1.${characterId}`;

export type TrackingStorage = Pick<Storage, 'getItem' | 'setItem'>;

interface Stored {
  tracked: string[];
  folded: boolean;
  /** Clicked by the player: it leads until something new comes. */
  picked: string | null;
}

/** Order on screen: the picked one, what can be handed in, the story, the rest. Pure, stable. */
export function trackedOrder(
  tracked: readonly string[],
  picked: string | null,
  isReady: (questId: string) => boolean,
  isStory: (questId: string) => boolean,
): string[] {
  const rank = (id: string) => (id === picked ? 0 : isReady(id) ? 1 : isStory(id) ? 2 : 3);
  return [...tracked].sort((a, b) => rank(a) - rank(b));
}

export function parseTracking(raw: string | null): Stored | null {
  if (raw === null) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null) return null;
    const { v, tracked, folded, picked } = value as Record<string, unknown>;
    if (v !== VERSION || !Array.isArray(tracked)) return null;
    const ids = tracked.filter((id): id is string => typeof id === 'string');
    const kept = [...new Set(ids)].slice(0, MAX_TRACKED);
    return {
      tracked: kept,
      folded: folded === true,
      picked: kept.find((id) => id === picked) ?? null,
    };
  } catch {
    return null;
  }
}

export class QuestTracking {
  private state: Stored;
  /** Nothing was stored for this character: the first log fills the tracker. */
  private fresh: boolean;

  constructor(
    private readonly storage: TrackingStorage | null,
    private readonly key: string,
  ) {
    let raw: string | null = null;
    try {
      raw = storage?.getItem(key) ?? null;
    } catch {
      // A disabled storage: memory only.
    }
    const stored = parseTracking(raw);
    this.fresh = stored === null;
    this.state = stored ?? { tracked: [], folded: false, picked: null };
  }

  get tracked(): readonly string[] {
    return this.state.tracked;
  }

  get picked(): string | null {
    return this.state.picked;
  }

  get folded(): boolean {
    return this.state.folded;
  }

  get full(): boolean {
    return this.state.tracked.length >= MAX_TRACKED;
  }

  has(questId: string): boolean {
    return this.state.tracked.includes(questId);
  }

  /** Adds at the end; false = the tracker is full. */
  add(questId: string): boolean {
    if (this.has(questId)) return true;
    if (this.full) return false;
    this.write({ tracked: [...this.state.tracked, questId] });
    return true;
  }

  remove(questId: string): void {
    if (this.has(questId)) {
      this.write({
        tracked: this.state.tracked.filter((id) => id !== questId),
        picked: this.state.picked === questId ? null : this.state.picked,
      });
    }
  }

  /** The maps and the compass point at this one from now on; null = back to the usual order. */
  pick(questId: string | null): void {
    if (this.state.picked === questId || (questId !== null && !this.has(questId))) return;
    this.write({ picked: questId });
  }

  setFolded(folded: boolean): void {
    if (folded !== this.state.folded) this.write({ folded });
  }

  /** A complete log: quests that no longer run leave; a new browser starts with the running ones. */
  sync(active: readonly string[]): void {
    const kept = this.state.tracked.filter((id) => active.includes(id));
    const tracked = this.fresh ? active.slice(0, MAX_TRACKED) : kept;
    this.fresh = false;
    if (tracked.length !== this.state.tracked.length || this.state.tracked.length === 0) {
      const { picked } = this.state;
      this.write({ tracked, picked: tracked.find((id) => id === picked) ?? null });
    }
  }

  private write(change: Partial<Stored>): void {
    this.state = { ...this.state, ...change };
    this.fresh = false;
    try {
      this.storage?.setItem(this.key, JSON.stringify({ v: VERSION, ...this.state }));
    } catch {
      // Full or disabled: the choice lasts until the page closes.
    }
  }
}
