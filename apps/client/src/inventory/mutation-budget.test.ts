import { INVENTORY_MUTATION_RATE_LIMIT } from '@ronnage/protocol';
import { describe, expect, it } from 'vitest';
import { MutationBudget } from './mutation-budget';

describe('MutationBudget', () => {
  it('allows the burst, then the rate of the server', () => {
    const { burst, perSecond } = INVENTORY_MUTATION_RATE_LIMIT;
    const budget = new MutationBudget();
    let sent = 0;
    while (budget.waitMs(0) === 0) {
      budget.spend(0);
      sent += 1;
    }
    // The margin below the bucket of the server costs the last one.
    expect(sent).toBe(burst - 1);
    const wait = budget.waitMs(0);
    expect(wait).toBeGreaterThan(0);
    expect(wait).toBeLessThanOrEqual(1000 / perSecond);
    expect(budget.waitMs(wait)).toBe(0);
  });
});
