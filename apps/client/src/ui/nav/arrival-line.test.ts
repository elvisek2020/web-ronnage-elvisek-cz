import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ArrivalLine } from './arrival-line';

describe('an arrival is said once (M6.3)', () => {
  let line: ArrivalLine;
  const notice = vi.fn();
  beforeEach(() => {
    vi.useFakeTimers();
    notice.mockClear();
    line = new ArrivalLine(700);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('goes into the banner that comes, never into a notice as well', () => {
    line.wait('Probouzíš se u kamene Kotvín.', notice);
    vi.advanceTimersByTime(300);
    expect(line.takenByBanner()).toBe('Probouzíš se u kamene Kotvín.');
    vi.advanceTimersByTime(5000);
    expect(notice).not.toHaveBeenCalled();
    expect(line.takenByBanner()).toBeNull();
  });

  it('leaves the banner its own second line when it says enough', () => {
    line.wait(null, notice);
    expect(line.takenByBanner()).toBeNull();
    vi.advanceTimersByTime(5000);
    expect(notice).not.toHaveBeenCalled();
  });

  it('is a notice where no banner comes', () => {
    line.wait(null, notice);
    vi.advanceTimersByTime(699);
    expect(notice).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(notice).toHaveBeenCalledTimes(1);
  });

  it('waits behind the veil of a jump, however long it takes', () => {
    line.setHeld(true);
    line.wait(null, notice);
    vi.advanceTimersByTime(4000);
    expect(notice).not.toHaveBeenCalled();
    line.setHeld(false);
    vi.advanceTimersByTime(700);
    expect(notice).toHaveBeenCalledTimes(1);
  });

  it('forgets everything with the world', () => {
    line.wait('x', notice);
    line.cancel();
    vi.advanceTimersByTime(5000);
    expect(notice).not.toHaveBeenCalled();
  });
});
