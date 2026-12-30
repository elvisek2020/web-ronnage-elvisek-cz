import { describe, expect, it } from 'vitest';
import { choose, onBeat, smoothness } from './record.mjs';

const STEP = 1000 / 60;
/** When the pictures of a game came, said with a tremble of up to 3 ms. */
const at = (n, late = 0) => 5 + n * STEP + late + 3 * Math.sin(n * 2.4);
const TIMES = Array.from({ length: 400 }, (_, n) => at(n));
const film = (times) => {
  const chosen = choose(times, { start: onBeat(times, STEP, 1000), step: STEP, count: 100 });
  return smoothness(chosen);
};

describe('a film of the real game', () => {
  it('finds the beat of the browser behind the tremble', () => {
    const start = onBeat(TIMES, STEP, 1000);
    expect(start).toBeGreaterThanOrEqual(1000);
    expect(start).toBeLessThan(1000 + STEP);
    expect(Math.abs((start - 5) / STEP - Math.round((start - 5) / STEP))).toBeLessThan(0.05);
  });

  it('takes one picture after the other', () => {
    expect(film(TIMES)).toEqual({ pictures: 100, missing: 0, left: 0 });
  });

  it('goes on evenly when the browser once loses half a step', () => {
    const slipped = TIMES.map((ms, n) => (n > 90 ? ms + STEP / 2 : ms));
    expect(film(slipped)).toEqual({ pictures: 100, missing: 0, left: 0 });
  });

  it('stands still where a picture was never taken, and catches up', () => {
    const gone = TIMES.filter((_, n) => n < 80 || n > 82);
    const { missing } = film(gone);
    expect(missing).toBeGreaterThanOrEqual(2);
    expect(missing).toBeLessThanOrEqual(3);
  });
});
