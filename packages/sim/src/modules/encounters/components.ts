import { defineComponent, type EntityId } from '../../core';
import type { SimEncounterResult } from './types';

/** Skills one after another; `next` = index of the one that comes at `atMs`. */
export interface EncounterTurn {
  skills: readonly string[];
  next: number;
  atMs: number;
  gapMs: number;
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
  /** Nobody is connected to the character since then. */
  readonly awaySinceMs: number | null;
  /** It is over; the creature goes with the next tick, a beaten one lies as long as every other. */
  readonly result: SimEncounterResult | null;
  /** When it ended, null = it goes on. */
  readonly endedMs: number | null;
}
export const EncounterRun = defineComponent<EncounterRun>('encounters.run');
