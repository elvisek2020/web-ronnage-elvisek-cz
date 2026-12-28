/** D2: the simulation and the wire say the same words, and asleep the only thing a client can learn is that nobody goes along. */
import {
  COMPANION_MOODS,
  COMPANION_ORDERS,
  COMPANION_REASONS,
  COMPANION_REJECT_REASONS,
  type CompanionMood,
  type CompanionOrder,
  type CompanionReason,
} from '@ronnage/protocol';
import {
  COMPANIONS_ERRORS,
  type CompanionChange,
  type CompanionMoodName,
  type CompanionOrderName,
} from '@ronnage/sim';
import { expect, it } from 'vitest';

type Same<A, B> = [A, B] extends [B, A] ? true : never;

it('the refusals are the same and in the same order, orders, moods and reasons have the same names', () => {
  expect(Object.keys(COMPANIONS_ERRORS)).toEqual(Object.keys(COMPANION_REJECT_REASONS));
  const same: [
    Same<CompanionOrder, CompanionOrderName>,
    Same<CompanionMood, CompanionMoodName>,
    Same<CompanionReason, CompanionChange>,
  ] = [true, true, true];
  expect(same).toHaveLength(3);
  expect(
    [COMPANION_ORDERS, COMPANION_MOODS, COMPANION_REASONS].map(({ length }) => length),
  ).toEqual([4, 5, 5]);
});
