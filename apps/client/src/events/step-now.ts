/**
 * R2.3 (docs/modules/client-events.md „Řetěz“): the step of a chain as the world and the maps need it: where it is, whether the own
 * character takes part, and which fires still burn. Pure; what the server said meets the guide of the content here.
 */
import type { EventChainGuide, EventStepGuide } from '@ronnage/content-schema';
import { stepGuideOf } from './event-guide';
import type { EventEntry } from './event-store';

/** One fire of the step. */
export interface StepFire {
  readonly index: number;
  readonly x: number;
  readonly z: number;
  readonly burns: boolean;
}

export interface StepNow {
  readonly chain: EventChainGuide;
  readonly step: EventStepGuide;
  /** Announced = the fires burn already, nobody can put them out yet. */
  readonly running: boolean;
  /** The step is announced or runs, it did not end. */
  readonly open: boolean;
  /** The character has the level of the chain: the server counts what it does. */
  readonly mine: boolean;
  readonly fires: readonly StepFire[];
}

/** Null = nothing goes on here, or this build does not know the step. */
export function stepNow(
  entry: EventEntry | null,
  guide: readonly EventChainGuide[],
  me: { readonly level: number; readonly zoneId: string },
): StepNow | null {
  if (entry?.state.kind !== 'chain') return null;
  const { id, out = [], phase, step: stepId } = entry.state;
  const chain = guide.find((one) => one.id === id);
  const step = stepGuideOf(guide, id, stepId);
  if (!chain || !step || chain.zone !== me.zoneId) return null;
  return {
    chain,
    step,
    running: phase === 'running',
    open: phase === 'running' || phase === 'announced',
    mine: me.level >= chain.minLevel,
    fires: (step.object?.points ?? []).map(({ x, z }, index) => ({
      index,
      x,
      z,
      burns: phase !== 'success' && !out.includes(index),
    })),
  };
}
