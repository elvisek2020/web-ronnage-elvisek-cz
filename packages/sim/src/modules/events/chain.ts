/**
 * R2.3 (docs/modules/events.md, "Řetěz"): the rules of a chain as pure functions. No world, no clock: what a step leads to, what
 * a restart makes of a stored chain and how many creatures come.
 */
import type { EventChain, InvasionWaveMob } from '@ronnage/content-schema';
import type { ChainRestorePayload, ChainState } from './types';

/** A chain nobody has seen yet: it may start at once. */
export const FRESH_CHAIN: ChainState = { step: null, aftermath: null, nextAtMs: 0 };

/** A step is announced: whatever stayed of the last time is over. */
export const inStep = (step: string): ChainState => ({ step, aftermath: null, nextAtMs: 0 });

/** The rest after the last step, with an aftermath or without. */
export function atRest(
  chain: Pick<EventChain, 'pause_s' | 'aftermaths'>,
  nowMs: number,
  aftermath?: string,
): ChainState {
  const lasting = aftermath === undefined ? undefined : chain.aftermaths[aftermath];
  return {
    step: null,
    aftermath:
      aftermath !== undefined && lasting
        ? { id: aftermath, untilMs: nowMs + lasting.duration_s * 1000 }
        : null,
    nextAtMs: nowMs + chain.pause_s * 1000,
  };
}

/** Where a chain is after `step` ended. */
export function nextState(
  chain: Pick<EventChain, 'steps' | 'pause_s' | 'aftermaths'>,
  step: string,
  outcome: 'success' | 'failure',
  nowMs: number,
): ChainState {
  const ended = chain.steps[step];
  const next = outcome === 'success' ? ended?.on_success : ended?.on_failure;
  return next?.step === undefined ? atRest(chain, nowMs, next?.aftermath) : inStep(next.step);
}

/**
 * What a restart makes of the stored state. A step begins again unless it is unknown, too old, or the chain only starts by a
 * command: then it rests, counted from the moment it was stored. Times that are over are over, and none is longer than the
 * content says: a clock that was wrong when the row was written must not hold a chain for a year.
 */
export function restoredState(
  chain: Pick<EventChain, 'steps' | 'pause_s' | 'aftermaths' | 'presence' | 'resume'>,
  stored: Omit<ChainRestorePayload, 'chainId'>,
  nowMs: number,
): ChainState {
  const { step, aftermath, aftermathLeftMs, nextInMs, ageMs } = stored;
  if (step !== null) {
    const goesOn =
      chain.presence !== undefined &&
      Object.hasOwn(chain.steps, step) &&
      ageMs <= chain.resume.max_age_s * 1000;
    if (goesOn) return inStep(step);
    return { ...atRest(chain, nowMs), nextAtMs: nowMs + Math.max(0, chain.pause_s * 1000 - ageMs) };
  }
  const known =
    aftermath !== null && Object.hasOwn(chain.aftermaths, aftermath)
      ? chain.aftermaths[aftermath]
      : undefined;
  const leftMs = Math.min(aftermathLeftMs, (known?.duration_s ?? 0) * 1000);
  return {
    step: null,
    aftermath: aftermath !== null && leftMs > 0 ? { id: aftermath, untilMs: nowMs + leftMs } : null,
    nextAtMs: nowMs + Math.min(Math.max(0, nextInMs), chain.pause_s * 1000),
  };
}

/** Creatures of a group for `fighters` characters around (at least one, at most `max_fighters`). */
export function scaledCount(
  count: number,
  { per_fighter: perFighter, max_fighters: most }: EventChain['scale'],
  fighters: number,
): number {
  const n = Math.min(most, Math.max(1, fighters));
  // 2 × (1 + 0.7 × 1) is 3.4000000000000004 in floats: a hair above a whole number is not one more creature.
  return Math.ceil(Number((count * (1 + perFighter * (n - 1))).toFixed(6)));
}

/** Templates of some groups for that many characters, group by group. */
export function scaledTemplates(
  mobs: readonly InvasionWaveMob[],
  scale: EventChain['scale'],
  fighters: number,
): string[] {
  return mobs.flatMap(({ mob, count }) =>
    Array.from({ length: scaledCount(count, scale, fighters) }, () => mob),
  );
}
