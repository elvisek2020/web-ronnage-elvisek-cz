/**
 * D2 (docs/modules/client-companions.md): what the server said about the own companion. `companion_state` is always whole; what changed since the one before is
 * worth a word (`answerTo`). Nobody has one = `own` null: then nothing of him is on the page.
 */
import type { CompanionMood, CompanionStateMessage } from '@ronnage/protocol';
import type { CompanionAnswer } from './talk';

export type OwnCompanion = NonNullable<CompanionStateMessage['own']>;

/** With these he has a place in the world (`companion_body`). */
const THERE: ReadonlySet<CompanionMood> = new Set(['with', 'waits', 'stays_out']);
export const isThere = (own: Pick<OwnCompanion, 'mood'> | null): boolean =>
  own !== null && THERE.has(own.mood);

/** What he says to the change; null = nothing, also after `self`, when the server only repeats itself. `late` = he was left behind and comes on foot. Pure. */
export function answerTo(
  before: OwnCompanion | null,
  now: OwnCompanion | null,
  late: boolean,
): CompanionAnswer | null {
  if (!now || !before) return null;
  if (before.mood === 'comes' && now.mood === 'with') return late ? 'on_foot' : null;
  // K1: a fight he only watches begins. Nobody shall wait for a bun in it.
  if (now.watches && !before.watches && before.mood === 'with') return 'watches';
  switch (now.reason) {
    case 'refuses':
      return now.mood === 'stays_out' && before.mood !== 'stays_out' ? 'refuses' : null;
    case 'back':
      return 'back';
    case 'company':
      return 'company';
    case 'order':
      if (now.mood === before.mood) return null;
      if (now.mood === 'home') return 'goes_home';
      if (now.mood === 'waits') return 'waits';
      return before.mood === 'home' ? 'whistled' : 'follows';
    default:
      return null;
  }
}

export interface CompanionChange {
  readonly before: OwnCompanion | null;
  readonly now: OwnCompanion | null;
  readonly answer: CompanionAnswer | null;
}

export class CompanionStore {
  private current: OwnCompanion | null = null;
  /** He was left behind and is on his way. */
  private late = false;
  private pebbleAtMs = 0;
  private repeats = true;

  get own(): OwnCompanion | null {
    return this.current;
  }

  /** He is on the way with his friend: not at home. */
  get isAway(): boolean {
    return this.current !== null && this.current.mood !== 'home';
  }

  /** He has a pebble in his hand. */
  hasPebble(nowMs: number): boolean {
    return nowMs >= this.pebbleAtMs;
  }

  apply({ own }: CompanionStateMessage, nowMs: number): CompanionChange {
    const before = this.repeats ? null : this.current;
    this.repeats = false;
    this.current = own;
    if (own?.reason === 'on_foot') this.late = true;
    const answer = answerTo(before, own, this.late);
    if (own?.mood !== 'comes') this.late = false;
    this.pebbleAtMs = nowMs + (own?.pebbleMs ?? 0);
    return { before, now: own, answer };
  }

  threw(restMs: number, nowMs: number): void {
    this.pebbleAtMs = nowMs + restMs;
  }

  /** `self`: the server says everything anew, so the next state is no change. */
  anew(): void {
    this.repeats = true;
    this.late = false;
  }
}
