import { describe, expect, it } from 'vitest';
import { ServerClock } from './server-clock';

/** The server is an hour ahead of this computer. */
const AHEAD = 3_600_000;
const NOW = 5_000_000;

describe('the time of the server', () => {
  it('is the clock of the computer until the first message, then at once that one', () => {
    const clock = new ServerClock();
    expect(clock.offsetAt(NOW)).toBe(0);
    clock.hear(NOW + AHEAD - 200, NOW, true);
    expect(clock.offsetAt(NOW)).toBe(AHEAD - 200);
  });

  it('the quickest message counts: a late one moves nothing, a quicker one glides in', () => {
    const clock = new ServerClock();
    clock.hear(NOW + AHEAD - 200, NOW, true);
    clock.hear(NOW + 1_000 + AHEAD - 900, NOW + 1_000);
    expect(clock.offsetAt(NOW + 1_000)).toBe(AHEAD - 200);
    clock.hear(NOW + 2_000 + AHEAD - 40, NOW + 2_000);
    expect(clock.offsetAt(NOW + 2_000)).toBe(AHEAD - 200);
    expect(clock.offsetAt(NOW + 2_200)).toBe(AHEAD - 150);
    expect(clock.offsetAt(NOW + 9_000)).toBe(AHEAD - 40);
  });

  it('the time never runs backwards, whatever comes', () => {
    const clock = new ServerClock();
    let last = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < 2_000; i++) {
      const now = NOW + i * 16;
      // Late by 20 to 400 ms, and now and then the server sets its clock by up to a second.
      const late = 20 + ((i * 7919) % 380);
      const set = Math.floor(i / 500) * -250;
      if (i % 40 === 0) clock.hear(now + AHEAD + set - late, now, i % 500 === 0);
      const world = now + clock.offsetAt(now);
      expect(world).toBeGreaterThan(last);
      last = world;
    }
  });

  it('a clock set by the server counts also when it goes back, a large step at once', () => {
    const clock = new ServerClock();
    clock.hear(NOW + AHEAD, NOW, true);
    clock.hear(NOW + 1_000 + AHEAD - 600, NOW + 1_000, true);
    expect(clock.offsetAt(NOW + 1_000)).toBe(AHEAD);
    expect(clock.offsetAt(NOW + 9_000)).toBe(AHEAD - 600);
    clock.hear(NOW + 10_000 - AHEAD, NOW + 10_000, true);
    expect(clock.offsetAt(NOW + 10_000)).toBe(-AHEAD);
  });

  it('believes a slightly earlier time after hours: the clocks drift apart', () => {
    const clock = new ServerClock();
    clock.hear(NOW + AHEAD, NOW, true);
    const later = NOW + 3_600_000;
    clock.hear(later + AHEAD - 300, later);
    expect(clock.offsetAt(later + 60_000)).toBe(AHEAD - 300);
  });

  it('goes on when somebody sets the clock of the computer, forwards or back', () => {
    for (const setBy of [30_000, -90_000]) {
      const clock = new ServerClock();
      // The counting clock began 4000 s after the epoch.
      const at = (now: number) => clock.check(now, now - 4_000_000);
      const after = (now: number) => clock.check(now, now - setBy - 4_000_000);
      at(NOW);
      clock.hear(NOW + AHEAD, NOW, true);
      at(NOW + 5_000);
      expect(clock.offsetAt(NOW + 5_000)).toBe(AHEAD);
      const now = NOW + 5_016 + setBy;
      after(now);
      expect(now + clock.offsetAt(now)).toBe(NOW + 5_016 + AHEAD);
      // A quicker message still counts, and a slower one not.
      clock.hear(now + 1_000 - setBy + AHEAD - 400, now + 1_000);
      expect(clock.offsetAt(now + 9_000)).toBe(AHEAD - setBy);
      clock.hear(now + 10_000 - setBy + AHEAD + 40, now + 10_000);
      after(now + 20_000);
      expect(clock.offsetAt(now + 20_000)).toBe(AHEAD - setBy + 40);
    }
  });

  it('small steps of the two clocks of a computer are no setting', () => {
    const clock = new ServerClock();
    clock.check(NOW, 0);
    clock.hear(NOW + AHEAD, NOW, true);
    clock.check(NOW + 1_100, 1_000);
    expect(clock.offsetAt(NOW + 1_100)).toBe(AHEAD);
  });
});
