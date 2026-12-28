import { expect, it } from 'vitest';
import { FLARE_S, lightOf, RuneMotes } from './motes';

it('rises once and is no draw call before and after', () => {
  const motes = new RuneMotes();
  motes.step(1, 500);
  expect(motes.points.visible).toBe(false);
  motes.flare('#b5532f');
  motes.step(0.1, 500);
  expect([motes.rising, motes.points.visible]).toEqual([true, true]);
  motes.step(FLARE_S, 500);
  expect([motes.rising, motes.points.visible]).toEqual([false, false]);
  motes.dispose();
});

it('makes fire of red paint and leaves blue alone', () => {
  const hue = (color: string) => lightOf(color).getHSL({ h: 0, s: 0, l: 0 }).h;
  expect(hue('#b5532f')).toBeGreaterThan(0.04);
  expect(hue('#3f6fb5')).toBeCloseTo(0.6, 1);
});
