/**
 * P1: `features/tide` has two halves with one owner each (docs/milestones/T1.md §5): `motion.ts` moves the own figure, `picture.ts` shows. Both get the
 * same sea and hear the same hooks.
 */
import type { TideCarry } from '@ronnage/protocol';
import type { ClientFeaturePart } from '../../host/parts';

export type TidePart = Pick<
  ClientFeaturePart,
  | 'bodyChanged'
  | 'bodyGone'
  | 'died'
  | 'dispose'
  | 'frame'
  | 'hears'
  | 'levelChanged'
  | 'otherIntent'
  | 'roomChanged'
  | 'selfChanged'
  | 'selfReady'
  | 'zoneChanged'
> & {
  /** `tide_carry`: the four seconds before the current takes the character along, null = they are over. */
  carry?(carry: TideCarry | null): void;
};
