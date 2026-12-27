/** P5 (docs/milestones/T2.md §7.4): the string of lights over the sea as one player sees it, from the quests it has finished. Pure. */
import type { TideLight } from '@ronnage/content-schema';

export interface LightNow {
  readonly id: string;
  readonly x: number;
  readonly z: number;
  /** Hangs there and burns; the others are not there at all, not even their posts. */
  readonly burns: boolean;
}

export const lightsNow = (
  lights: readonly TideLight[] | undefined,
  isDone: (questId: string) => boolean,
): LightNow[] => (lights ?? []).map(({ at, id, quest }) => ({ id, ...at, burns: isDone(quest) }));

/** Then something answers from the fog: short, long, short. */
export const isStringWhole = (lights: readonly LightNow[]): boolean =>
  lights.length > 0 && lights.every(({ burns }) => burns);
