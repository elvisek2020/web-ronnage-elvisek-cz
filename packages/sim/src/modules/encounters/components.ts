import { defineComponent, type EntityId } from '../../core';
import type { EncounterNoise, SimEncounterResult } from './types';

/** Skills one after another; `next` = index of the one that comes at `atMs`. */
export interface EncounterTurn {
  skills: readonly string[];
  next: number;
  atMs: number;
  gapMs: number;
}

/** PV1: a silence that goes on: it grows quiet until `listensMs`, then the creature listens until `endsMs`. */
export interface EncounterSilence {
  /** Index of the phase whose hush it is: the fight may come into the next one meanwhile. */
  phase: number;
  listensMs: number;
  endsMs: number;
  /** The first noise that counted, null = he is quiet so far. */
  loud: EncounterNoise | null;
}

/** HN: one thing that hangs over the arena. */
export interface EncounterDrop {
  /** It may be pulled from then on. */
  readyAtMs: number;
  /** It falls and is down then, null = it does not fall. */
  downAtMs: number | null;
}

/**
 * R2.4: a fight that belongs to one character. Sits on its creature, so it is gone with it; never persisted. All times are
 * `clock.nowMs`. Written only by `encounters`.
 */
export interface EncounterRun {
  readonly encounterId: string;
  readonly characterId: string;
  /** The character it fights; a fight ends with its entity. */
  readonly fighter: EntityId;
  readonly startedMs: number;
  /** Until then nobody can strike. */
  readonly preludeEndsMs: number;
  /** Index of the phase; only ever grows, whatever heals him. */
  readonly phase: number;
  /** Next move of the phase: which one and when. */
  readonly move: number;
  readonly moveAtMs: number;
  /** When the last move began, null = none yet. */
  readonly movedMs: number | null;
  /** Next special of the phase, `Infinity` without one. */
  readonly specialAtMs: number;
  /** The move that is going on. */
  readonly turn: EncounterTurn | null;
  readonly hurried: boolean;
  /** HN, PV1: until then the skin is open (`encounter.skin`), 0 = shut. Without a skin it stays 0. */
  readonly openUntilMs: number;
  readonly silence: EncounterSilence | null;
  /** In the order of `encounter.drops.places`, empty without them. */
  readonly drops: readonly EncounterDrop[];
  /** Every rope slips from his hands until then. */
  readonly slipsUntilMs: number;
  /** Draughts that went down since the fight began. */
  readonly drunk: number;
  /** Number of the last `quest_use` of a rope: the attack that goes on afterwards walks under it. */
  readonly seq: number;
  /** Nobody is connected to the character since then. */
  readonly awaySinceMs: number | null;
  /** It is over; the creature goes with the next tick, a beaten one lies as long as every other. */
  readonly result: SimEncounterResult | null;
  /** When it ended, null = it goes on. */
  readonly endedMs: number | null;
}
export const EncounterRun = defineComponent<EncounterRun>('encounters.run');
