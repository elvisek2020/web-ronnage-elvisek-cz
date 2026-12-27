/**
 * R2.3 (docs/modules/client-events.md „Řetěz“): the step of an event that runs now, and its open fires, as the maps and the compass
 * show them. Pure; the feature `event-chains` says what there is (`NavHud.setEvents`).
 */
import type { StepNow } from '../../events/step-now';

export interface EventPlace {
  readonly key: string;
  readonly kind: 'step' | 'fire';
  readonly x: number;
  readonly z: number;
  /** Ground of the step (m); a fire is a point. */
  readonly radius: number;
  /** P5: the open place is a lamp nobody has lit yet: a flame would say the opposite. */
  readonly dark?: true;
  /** Words under the pointer and at the compass. */
  readonly label: string;
}

/** Nothing once the step has ended, and nothing for whoever is below the level of the chain. */
export function eventPlacesOf(
  now: StepNow | null,
  words: { step(now: StepNow): string; fire: string },
): EventPlace[] {
  if (!now?.open || !now.mine) return [];
  const { step, fires } = now;
  return [
    { key: 'event', kind: 'step', ...step.place, label: words.step(now) },
    ...fires
      .filter(({ burns }) => burns)
      .map(({ index, x, z }): EventPlace => ({
        key: `fire:${index}`,
        kind: 'fire',
        x,
        z,
        radius: 0,
        ...(step.lights && { dark: true as const }),
        label: words.fire,
      })),
  ];
}

interface Ground {
  readonly x: number;
  readonly z: number;
}

/** Metres to the edge of its ground, 0 = inside. */
export const metresToEvent = ({ radius, x, z }: EventPlace, from: Ground): number =>
  Math.max(0, Math.hypot(x - from.x, z - from.z) - radius);

/** The goal of a followed contract is this very step: one mark is enough. */
export const leadsToEvent = (goal: Ground | null | undefined, { x, z }: EventPlace): boolean =>
  goal?.x === x && goal.z === z;
