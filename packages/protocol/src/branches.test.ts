import { describe, expect, it } from 'vitest';
import {
  ANSWER_GM_REJECT_REASONS,
  BRANCH_REJECT_REASONS,
  BranchChooseSchema,
  BranchLearnSchema,
  parseBranchState,
} from './branches';
import { GmCommandSchema } from './chat';
import { CLIENT_MESSAGE_RATE_LIMITS } from './client-messages';
import { INVENTORY_MUTATION_RATE_LIMIT } from './inventory';

describe('R3: answers on the wire', () => {
  it('two intents, once a second each, out of the budget of the bag', () => {
    expect(CLIENT_MESSAGE_RATE_LIMITS).toMatchObject({ branch_choose: 1, branch_learn: 1 });
    expect(INVENTORY_MUTATION_RATE_LIMIT.types).toEqual(
      expect.arrayContaining(['branch_choose', 'branch_learn']),
    );
    expect(BranchChooseSchema.safeParse({ answer: 'go' }).success).toBe(true);
    for (const bad of [{ answer: null }, { answer: 'both' }, { answer: 'go', rank: 2 }, {}])
      expect(BranchChooseSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    for (const [rank, fits] of [
      [1, false], // the first button comes with the answer
      [2, true],
      [3, true],
      [6, true], // the last rule (P6); whether it is open says the content
      [7, false],
      [2.5, false],
    ] as const)
      expect(BranchLearnSchema.safeParse({ rank }).success, `${rank}`).toBe(fits);
  });

  it('a state is whole or nothing: an answer has at least its first button', () => {
    const none = { answer: null, rank: 0 };
    const own = { answer: 'stay', rank: 2 };
    const lent = { answer: 'go', rank: 1, by: 'trial' };
    for (const state of [
      none,
      own,
      { answer: 'go', rank: 6 },
      { ...none, lent },
      { ...own, lent: { ...lent, by: 'staff' } },
      { ...own, again: true },
    ])
      expect(parseBranchState(state)).toEqual(state);
    for (const bad of [
      { answer: null, rank: 1 },
      { answer: 'stay', rank: 0 },
      { answer: 'stay', rank: 7 },
      { ...own, lent: { ...lent, rank: 0 } },
      { ...own, lent: { ...lent, by: 'friend' } },
      { ...own, more: 1 },
      null,
    ])
      expect(parseBranchState(bad), JSON.stringify(bad)).toBeNull();
  });

  it('staff lends itself one answer, one button when it does not say how many', () => {
    const parse = (rest: object) => GmCommandSchema.safeParse({ cmd: 'answer', ...rest });
    expect(parse({ answer: 'stay', rank: 3 }).data).toEqual({
      cmd: 'answer',
      answer: 'stay',
      rank: 3,
    });
    expect(parse({ answer: null }).data).toEqual({ cmd: 'answer', answer: null, rank: 1 });
    // Only its own character: there is no target to name.
    for (const bad of [
      {},
      { answer: 'stay', rank: 0 },
      { answer: 'stay', rank: 7 },
      { answer: 'stay', target: 'Alfa' },
    ])
      expect(parse(bad).success, JSON.stringify(bad)).toBe(false);
  });

  it('every refusal has its words', () => {
    for (const { i18nKey } of Object.values(BRANCH_REJECT_REASONS))
      expect(i18nKey).toMatch(/^error\./);
    for (const { i18nKey } of Object.values(ANSWER_GM_REJECT_REASONS))
      expect(i18nKey).toMatch(/^ui\.gm\.result\./);
  });
});
