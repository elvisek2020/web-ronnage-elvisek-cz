import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { WorldClock } from './clock';

beforeEach(() => void vi.useFakeTimers({ now: 1_000_000 }));
afterEach(() => void vi.useRealTimers());

it('is the clock of the computer until the server says its time, then that one', () => {
  const clock = new WorldClock();
  expect(clock.worldMs()).toBe(1_000_000);
  // The computer is ten minutes late; the message was read 40 ms after it came.
  clock.sync(1_600_000, 1_000_000 - 40);
  expect(clock.worldMs()).toBe(1_600_040);
  vi.advanceTimersByTime(5_000);
  expect(clock.worldMs()).toBe(1_605_040);
  clock.sync(1_605_000, 1_005_000);
  expect(clock.worldMs()).toBe(1_605_000);
});
