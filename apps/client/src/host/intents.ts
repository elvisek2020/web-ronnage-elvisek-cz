/**
 * M4.20 (ADR 0082, docs/modules/client-host.md): the own intents of the player. Everything he asks his character to do
 * takes the place of what it was doing before; what exactly ends is one row of the table below, not a list of calls at
 * every place that sends something. A new thing one can walk to or read hears of it through `otherIntent` of its part.
 */
import type { RouteTarget } from '../route-target';
import { DecidingSeq, isOlderSeq, nextMoveSeq } from '../util/intents';

export type IntentKind =
  /** `move_to`. */
  | 'walk'
  | 'stop'
  /** Movement keys, also letting go of them; not their heartbeat. */
  | 'steer'
  | 'attack'
  /** A skill on an enemy, which may or may not need a walk. One on oneself or a friend is no intent. */
  | 'skill'
  /** The server walks the character into the range of that skill. */
  | 'skill_walk'
  /** To a drop or a person: the server walks there when it has to. */
  | 'approach'
  | 'travel'
  | 'sit_down'
  | 'stand_up'
  /** The server says that a cast with a duration runs. */
  | 'cast'
  /** Staff jumped to a waystone. */
  | 'staff_jump';

interface IntentRule {
  /**
   * Held movement keys: `release` = let go before the intent takes its number, so the server never sees the two race;
   * `rest` = they count again once they change; `keep` = nothing (or whoever asked has done it already).
   */
  readonly keys: 'release' | 'rest' | 'keep';
  /** Takes the next `seq`; `quiet` = but the intent before it decides which `path` counts until this one walks. */
  readonly number: 'own' | 'quiet' | 'none';
  /** Ends the auto-attack, so a waiting `attack` must not go out any more. */
  readonly endsAttack: boolean;
  /** What becomes of the marker of a long walk (`RouteTarget`). */
  readonly route: 'intend' | 'other' | 'cancel' | 'keep';
  /** The character does not go on to the person or thing it was heading for. */
  readonly endsWalk: boolean;
  /** The picture waits for the `path` with this number. */
  readonly path: boolean;
}

/* prettier-ignore */
export const INTENT_RULES: Readonly<Record<IntentKind, IntentRule>> = {
  walk:       { keys: 'release', number: 'own',   endsAttack: true,  route: 'intend', endsWalk: true,  path: false },
  stop:       { keys: 'release', number: 'own',   endsAttack: true,  route: 'cancel', endsWalk: true,  path: false },
  steer:      { keys: 'keep',    number: 'own',   endsAttack: true,  route: 'cancel', endsWalk: true,  path: false },
  // The keys were let go with the click; the attack itself may go out a moment later.
  attack:     { keys: 'keep',    number: 'own',   endsAttack: false, route: 'other',  endsWalk: true,  path: true },
  // Only a skill with a cast lets go of the keys, before this.
  skill:      { keys: 'keep',    number: 'quiet', endsAttack: false, route: 'keep',   endsWalk: false, path: false },
  skill_walk: { keys: 'rest',    number: 'none',  endsAttack: true,  route: 'other',  endsWalk: true,  path: true },
  approach:   { keys: 'release', number: 'own',   endsAttack: false, route: 'other',  endsWalk: true,  path: true },
  travel:     { keys: 'release', number: 'own',   endsAttack: true,  route: 'other',  endsWalk: true,  path: false },
  sit_down:   { keys: 'release', number: 'none',  endsAttack: true,  route: 'keep',   endsWalk: true,  path: false },
  stand_up:   { keys: 'keep',    number: 'none',  endsAttack: false, route: 'keep',   endsWalk: true,  path: false },
  cast:       { keys: 'keep',    number: 'none',  endsAttack: false, route: 'cancel', endsWalk: true,  path: false },
  staff_jump: { keys: 'keep',    number: 'none',  endsAttack: true,  route: 'other',  endsWalk: true,  path: false },
};

/** For `otherIntent`: whoever waits for the character to arrive somewhere stops waiting. */
export const endsWalk = (kind: IntentKind): boolean => INTENT_RULES[kind].endsWalk;

/**
 * An intent in two steps, for whoever sends it himself: `next()` lets go of the keys and gives the number (null = not
 * now, dead or outside the world), `commit(seq)` says that it went out.
 */
export interface MoveIntentSource {
  next(): number | null;
  commit(seq: number): void;
}

/** What a feature gets. */
export interface Intents {
  /**
   * One own intent. `send` gets its number (a kind without one: the newest number) and says whether it went out; only
   * then the number counts and everything else ends. Null = nothing happened.
   */
  start(kind: IntentKind, send: (seq: number) => boolean): number | null;
  readonly approach: MoveIntentSource;
  /** Another message or the server began one: whatever was under way before it is over. */
  began(kind: 'cast' | 'staff_jump'): void;
  began(kind: 'skill_walk', seq: number): void;
  /** The newest number; answers to older ones are old news. */
  readonly latest: number;
  isOld(seq: number): boolean;
}

export interface IntentParts {
  /** The own character is alive and in the world. */
  alive(): boolean;
  /** Tells the server that the movement keys are not held any more (`take`), then lets them rest. */
  releaseKeys(): void;
  restKeys(): void;
  endAttack(): void;
  /** Null = no world. */
  route(): Pick<RouteTarget, 'intend' | 'other' | 'cancel'> | null;
  /** The features hear of it. */
  told(kind: IntentKind): void;
  expectPath(seq: number): void;
}

/** One for the whole page: the numbers go on from one character to the next. */
export class OwnIntents implements Intents {
  private seq = 0;
  /** What the player did last, null = nothing yet. */
  last: IntentKind | null = null;
  private readonly deciding = new DecidingSeq();
  readonly approach: MoveIntentSource;

  constructor(private readonly parts: IntentParts) {
    this.approach = {
      next: () => {
        if (!parts.alive()) return null;
        parts.releaseKeys();
        return nextMoveSeq(this.seq);
      },
      commit: (seq) => {
        this.seq = seq;
        this.ended('approach', seq);
      },
    };
  }

  /** The newest number; answers to older ones are old news. */
  get latest(): number {
    return this.seq;
  }

  /** Does an answer with `seq` belong to the intent that moves the character? */
  decides(seq: number): boolean {
    return this.deciding.decides(seq, this.seq);
  }

  isOld(seq: number): boolean {
    return isOlderSeq(seq, this.seq);
  }

  start(kind: IntentKind, send: (seq: number) => boolean): number | null {
    const rule = INTENT_RULES[kind];
    // Held keys are let go of also by a character that has just died.
    if (kind !== 'steer' && !this.parts.alive()) return null;
    if (rule.keys === 'release') this.parts.releaseKeys();
    const before = this.seq;
    const seq = rule.number === 'none' ? (send(before) ? before : null) : this.take(send);
    if (seq === null) return null;
    if (rule.number === 'quiet') this.deciding.skill(before);
    this.ended(kind, seq);
    return seq;
  }

  /** An intent somebody else began: the server (`cast`, `skill_walk` with the number of its skill) or another message. */
  began(kind: 'cast' | 'staff_jump'): void;
  began(kind: 'skill_walk', seq: number): void;
  began(kind: IntentKind, seq?: number): void {
    if (seq !== undefined) this.deciding.walks(seq);
    this.ended(kind, seq ?? this.seq);
  }

  /** The next number for a message that ends nothing by itself (letting go of the keys); null = it did not go out. */
  take(send: (seq: number) => boolean): number | null {
    const seq = nextMoveSeq(this.seq);
    if (!send(seq)) return null;
    this.seq = seq;
    return seq;
  }

  private ended(kind: IntentKind, seq: number): void {
    const { parts } = this;
    const rule = INTENT_RULES[kind];
    this.last = kind;
    if (rule.endsAttack) parts.endAttack();
    const route = parts.route();
    if (rule.route === 'intend') route?.intend(seq);
    else if (rule.route !== 'keep') route?.[rule.route]();
    parts.told(kind);
    if (rule.keys === 'rest') parts.restKeys();
    if (rule.path) parts.expectPath(seq);
  }
}
