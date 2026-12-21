import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CharacterSaveBarrier } from '../src/characters/save-barrier';

/** CharacterSaveBarrier (M4.2 §7.2): count-based holds per account, waits with a timeout. */
describe('CharacterSaveBarrier', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** Settles `promise` within the fake clock; returns whether it resolved. */
  async function resolvedWithin(promise: Promise<void>, ms: number): Promise<boolean> {
    let done = false;
    void promise.then(() => {
      done = true;
    });
    await vi.advanceTimersByTimeAsync(ms);
    return done;
  }

  it('resolves at once when the account has no holds', async () => {
    const barrier = new CharacterSaveBarrier();
    expect(await resolvedWithin(barrier.waitFor('a', 2000), 0)).toBe(true);
  });

  it('waits until the hold is released', async () => {
    const barrier = new CharacterSaveBarrier();
    const release = barrier.hold('a');
    const waiting = barrier.waitFor('a', 2000);
    expect(await resolvedWithin(waiting, 500)).toBe(false);
    release();
    expect(await resolvedWithin(waiting, 0)).toBe(true);
    expect(barrier.holdsOf('a')).toBe(0);
  });

  it('counts holds: free only after every hold was released', async () => {
    const barrier = new CharacterSaveBarrier();
    const first = barrier.hold('a');
    const second = barrier.hold('a');
    expect(barrier.holdsOf('a')).toBe(2);
    const waiting = barrier.waitFor('a', 2000);
    first();
    expect(await resolvedWithin(waiting, 100)).toBe(false);
    second();
    expect(await resolvedWithin(waiting, 0)).toBe(true);
  });

  it('makes release idempotent (a second call does not free another hold)', async () => {
    const barrier = new CharacterSaveBarrier();
    const first = barrier.hold('a');
    barrier.hold('a');
    first();
    first();
    expect(barrier.holdsOf('a')).toBe(1);
    expect(await resolvedWithin(barrier.waitFor('a', 2000), 100)).toBe(false);
  });

  it('resolves after the timeout when the hold is never released (never rejects)', async () => {
    const barrier = new CharacterSaveBarrier();
    barrier.hold('a');
    const waiting = barrier.waitFor('a', 2000);
    expect(await resolvedWithin(waiting, 1999)).toBe(false);
    expect(await resolvedWithin(waiting, 1)).toBe(true);
    await expect(waiting).resolves.toBeUndefined();
  });

  it('keeps accounts apart and wakes every waiter of an account', async () => {
    const barrier = new CharacterSaveBarrier();
    const releaseA = barrier.hold('a');
    barrier.hold('b');
    const a1 = barrier.waitFor('a', 2000);
    const a2 = barrier.waitFor('a', 2000);
    const b = barrier.waitFor('b', 2000);
    expect(await resolvedWithin(barrier.waitFor('c', 2000), 0)).toBe(true);
    releaseA();
    expect(await resolvedWithin(a1, 0)).toBe(true);
    expect(await resolvedWithin(a2, 0)).toBe(true);
    expect(await resolvedWithin(b, 100)).toBe(false);
  });

  it('starts a new hold after a release (waiters from before are already resolved)', async () => {
    const barrier = new CharacterSaveBarrier();
    barrier.hold('a')();
    const release = barrier.hold('a');
    const waiting = barrier.waitFor('a', 2000);
    expect(await resolvedWithin(waiting, 100)).toBe(false);
    release();
    expect(await resolvedWithin(waiting, 0)).toBe(true);
  });
});
