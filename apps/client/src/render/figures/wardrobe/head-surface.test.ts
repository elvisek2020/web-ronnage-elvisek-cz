import { describe, expect, it } from 'vitest';
import { lightOnSkin } from './head-surface';

describe('light on the skin of a portrait', () => {
  it('gives dark skin more light from ahead and less from behind, the palest a little less', () => {
    const [pale, fair, tan, deep] = ['#f6dfd0', '#ecc7ab', '#ad7c55', '#5a3b2c'].map(lightOnSkin);
    expect(pale!.ahead).toBeLessThan(1);
    expect(pale!.ahead).toBeGreaterThan(0.85);
    expect(fair).toEqual({ ahead: expect.closeTo(1, 1) as number, behind: 1 });
    expect(tan!.ahead).toBeGreaterThan(1);
    expect(deep!.ahead).toBeGreaterThan(tan!.ahead);
    expect(deep!.ahead).toBeLessThan(1.8);
    expect(deep!.behind).toBeLessThan(0.7);
  });
});
