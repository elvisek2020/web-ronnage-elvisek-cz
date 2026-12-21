import { describe, expect, it } from 'vitest';
import { barPercent } from './combat-hud';

describe('barPercent', () => {
  it('maps value/max to 0..100', () => {
    expect(barPercent(50, 200)).toBe(25);
    expect(barPercent(300, 200)).toBe(100);
    expect(barPercent(-5, 200)).toBe(0);
    expect(barPercent(5, 0)).toBe(0);
    expect(barPercent(Number.NaN, 10)).toBe(0);
  });
});
