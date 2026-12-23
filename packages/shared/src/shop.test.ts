import { describe, expect, it } from 'vitest';
import { buyTotal, buyUnitPrice, isJunk, isSellable, sellTotal, sellUnitPrice } from './shop';

const RULES = { sell_factor: { material: 1, weapon: 0.2, armor: 0.2, consumable: 0.25 } };

describe('shop totals (M6)', () => {
  it('rounds per piece, never on the sum', () => {
    // 22 × 1.15 = 25.3 → 26 a piece, 10 pieces = 260 (not ceil(253)).
    expect(buyUnitPrice({ price: 22 }, { price_factor: 1.15 })).toBe(26);
    expect(buyTotal({ price: 22 }, { price_factor: 1.15 }, 10)).toBe(260);
    expect(
      sellTotal([
        { unit: 6, qty: 9 },
        { unit: 96, qty: 1 },
      ]),
    ).toBe(150);
    expect(sellTotal([])).toBe(0);
  });

  it('rounds like exact fractions for every price and shop factor, and never pays more than half', () => {
    for (let price = 1; price <= 5_000; price++) {
      for (const percent of [100, 110, 115]) {
        const buy = buyUnitPrice({ price }, { price_factor: percent / 100 });
        expect(buy).toBe(Math.floor((price * percent + 99) / 100));
        for (const type of ['weapon', 'armor', 'consumable'] as const) {
          const share = type === 'consumable' ? 25 : 20;
          const sell = sellUnitPrice({ type, price }, RULES);
          expect(sell).toBe(Math.max(1, Math.floor((price * share) / 100)));
          // The content rule of M6.md §4.2.5; below 3 gold one coin back is already half.
          if (price >= 3) expect(buy).toBeGreaterThan(2 * sell);
        }
      }
      expect(sellUnitPrice({ type: 'material', price }, RULES)).toBe(price);
    }
    expect(sellUnitPrice({ type: 'material', price: 0 }, RULES)).toBe(0);
  });

  it('answers null when the total leaves the safe integers', () => {
    expect(sellTotal([{ unit: Number.MAX_SAFE_INTEGER, qty: 2 }])).toBeNull();
    const huge = { unit: Number.MAX_SAFE_INTEGER, qty: 1 };
    expect(sellTotal([huge, huge])).toBeNull();
  });

  it('knows junk and unsellable things', () => {
    expect(isJunk({ type: 'material' })).toBe(true);
    expect(isJunk({ type: 'weapon' })).toBe(false);
    expect(isSellable({ type: 'weapon', price: 1 }, RULES)).toBe(true);
    expect(isSellable({ type: 'weapon', price: 0 }, RULES)).toBe(false);
  });
});
