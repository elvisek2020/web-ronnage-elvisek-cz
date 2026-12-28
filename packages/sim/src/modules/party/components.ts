import { defineComponent } from '../../core';
import type { PartyStepEnd } from './types';

/** @internal A bond as it was when it gave a creature the first blow. */
export interface Crew {
  readonly characterIds: readonly string[];
}

/** @internal When a character last did something in this fight (`clock.nowMs`). */
export interface Hand {
  /** Struck the creature, turned it or set out at it with an attack or a spell. */
  readonly foughtMs?: number;
  /** Was struck at by it: a hand only for somebody who does something himself (`PartyState.deeds`), or a parked character would live off the creatures that come to it. */
  readonly struckMs?: number;
  /** Healed, shielded or helped somebody who fought it. */
  readonly helpedMs?: number;
}

/** @internal On a creature somebody of a bond fights: who had a hand in it, and which crews. Goes with the creature, never on one that nobody of a bond has touched. */
export interface Hands {
  readonly byCharacter: Readonly<Record<string, Hand>>;
  readonly crews: readonly Crew[];
}
export const Hands = defineComponent<Hands>('party.hands');

/** On a character in step: beside whom. */
export interface StepsWith {
  readonly characterId: string;
  /** Why the own strength comes back once the fight is over, null = it does not. */
  readonly ending: PartyStepEnd | null;
}
export const StepsWith = defineComponent<StepsWith>('party.steps_with');
