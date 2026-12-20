/** Simulation time; advanced only by the Simulation (fixed step), never read from the OS. */
export interface Clock {
  /** Number of completed ticks. */
  readonly tick: number;
  /** Simulated milliseconds since start: always exactly `startMs + tick * tickMs`. */
  readonly nowMs: number;
}

export interface ManualClock extends Clock {
  /** Advance by one fixed tick. */
  advance(): void;
}

/**
 * Fixed-step clock. Time is derived from the tick count (not summed tick by tick), so tick
 * lengths that are not whole milliseconds (e.g. 1000/30) never accumulate floating-point drift.
 * Systems that need exact boundaries (cooldowns, durations) should still count in ticks.
 */
export function createManualClock(tickMs: number, startMs = 0): ManualClock {
  if (!Number.isFinite(tickMs) || tickMs <= 0) {
    throw new RangeError(`clock tickMs must be a finite number > 0, got ${tickMs}`);
  }
  if (!Number.isFinite(startMs) || startMs < 0) {
    throw new RangeError(`clock startMs must be a finite number >= 0, got ${startMs}`);
  }
  let tick = 0;
  return {
    get tick() {
      return tick;
    },
    get nowMs() {
      return startMs + tick * tickMs;
    },
    advance() {
      tick += 1;
    },
  };
}
