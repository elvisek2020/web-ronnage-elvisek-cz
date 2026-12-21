import { describe, expect, it } from 'vitest';
import { LeaveGate } from './leave-gate';

/** A promise with its resolve/reject exposed. */
function deferred(): {
  promise: Promise<void>;
  resolve: () => void;
  reject: (reason: unknown) => void;
} {
  let resolve!: () => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Manual timers: `fire()` runs every scheduled callback. */
function manualTimers(): {
  setTimer: (run: () => void, ms: number) => unknown;
  fire: () => void;
  delays: number[];
} {
  const runs: Array<() => void> = [];
  const delays: number[] = [];
  return {
    setTimer: (run, ms) => {
      runs.push(run);
      delays.push(ms);
      return runs.length;
    },
    fire: () => {
      for (const run of runs.splice(0)) run();
    },
    delays,
  };
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('LeaveGate', () => {
  it('resolves at once when no leave is in progress', async () => {
    const gate = new LeaveGate(2000, manualTimers().setTimer);
    expect(gate.leaving).toBe(false);
    await expect(gate.wait()).resolves.toBeUndefined();
  });

  it('lists characters only after the leave settled (finding 7 ordering)', async () => {
    const timers = manualTimers();
    const gate = new LeaveGate(2000, timers.setTimer);
    const leave = deferred();
    const order: string[] = [];
    gate.track(leave.promise);
    expect(gate.leaving).toBe(true);
    expect(timers.delays).toEqual([2000]);

    // What App.showCharacters does: wait, then call listCharacters.
    const listed = gate.wait().then(() => order.push('listCharacters'));
    await flush();
    expect(order).toEqual([]);
    order.push('leave settled');
    leave.resolve();
    await listed;
    expect(order).toEqual(['leave settled', 'listCharacters']);
    expect(gate.leaving).toBe(false);
  });

  it('treats a failed leave as settled', async () => {
    const gate = new LeaveGate(2000, manualTimers().setTimer);
    const leave = deferred();
    gate.track(leave.promise);
    leave.reject(new Error('socket closed'));
    await expect(gate.wait()).resolves.toBeUndefined();
    expect(gate.leaving).toBe(false);
  });

  it('stops waiting after the timeout when the leave hangs', async () => {
    const timers = manualTimers();
    const gate = new LeaveGate(2000, timers.setTimer);
    gate.track(new Promise<void>(() => {}));
    let done = false;
    const waiting = gate.wait().then(() => {
      done = true;
    });
    await flush();
    expect(done).toBe(false);
    timers.fire();
    await waiting;
    expect(done).toBe(true);
    expect(gate.leaving).toBe(false);
  });

  it('waits for the latest leave', async () => {
    const gate = new LeaveGate(2000, manualTimers().setTimer);
    const first = deferred();
    const second = deferred();
    gate.track(first.promise);
    gate.track(second.promise);
    let done = false;
    const waiting = gate.wait().then(() => {
      done = true;
    });
    first.resolve();
    await flush();
    expect(done).toBe(false);
    expect(gate.leaving).toBe(true);
    second.resolve();
    await waiting;
    expect(gate.leaving).toBe(false);
  });
});
