import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { WorldContext } from '../../host/context';
import { IDLE_MS, wakeLock } from './wake-lock';

let win: EventTarget;
let doc: EventTarget & { hidden: boolean };
let locks: { released: boolean; release: () => Promise<void> }[];
let refused: boolean;
const request = vi.fn(() => {
  if (refused) return Promise.reject(new Error('NotAllowedError'));
  const lock = {
    released: false,
    release: () => {
      lock.released = true;
      return Promise.resolve();
    },
  };
  locks.push(lock);
  return Promise.resolve(lock);
});
const held = () => locks.filter(({ released }) => !released).length;
const settled = () => vi.advanceTimersByTimeAsync(0);
const ctx = {} as WorldContext;

beforeEach(() => {
  vi.useFakeTimers();
  win = new EventTarget();
  doc = Object.assign(new EventTarget(), { hidden: false });
  locks = [];
  refused = false;
  request.mockClear();
  vi.stubGlobal('window', win);
  vi.stubGlobal('document', doc);
  vi.stubGlobal('navigator', { wakeLock: { request } });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('keeps the screen on in the world and gives it back at the end', async () => {
  const part = wakeLock(ctx);
  part.selfReady?.();
  await settled();
  expect([request.mock.calls, held()]).toEqual([[['screen']], 1]);
  part.dispose?.();
  expect(held()).toBe(0);
  win.dispatchEvent(new Event('pointerup'));
  await settled();
  expect(held()).toBe(0);
});

it('lets the tablet sleep after ten minutes without a touch; the next one asks again', async () => {
  wakeLock(ctx);
  await vi.advanceTimersByTimeAsync(IDLE_MS - 1000);
  win.dispatchEvent(new Event('pointerup'));
  await vi.advanceTimersByTimeAsync(IDLE_MS - 1000);
  expect(held()).toBe(1);
  await vi.advanceTimersByTimeAsync(1000);
  expect(held()).toBe(0);
  win.dispatchEvent(new Event('pointerup'));
  await settled();
  expect(held()).toBe(1);
  await vi.advanceTimersByTimeAsync(IDLE_MS);
  expect(held()).toBe(0);
});

it('asks again when the page is seen again: the system took it back', async () => {
  wakeLock(ctx);
  await settled();
  locks[0]!.released = true;
  doc.hidden = true;
  doc.dispatchEvent(new Event('visibilitychange'));
  await settled();
  expect(held()).toBe(0);
  doc.hidden = false;
  doc.dispatchEvent(new Event('visibilitychange'));
  await settled();
  expect(held()).toBe(1);
});

it('takes a refusal for an answer and tries with the next touch', async () => {
  refused = true;
  wakeLock(ctx);
  await settled();
  refused = false;
  win.dispatchEvent(new Event('pointerup'));
  await settled();
  expect(held()).toBe(1);
});

it('a visit that ends while it asks keeps nothing, and an old browser is fine', async () => {
  wakeLock(ctx).dispose?.();
  await settled();
  expect(held()).toBe(0);
  vi.stubGlobal('navigator', {});
  expect(() => wakeLock(ctx).dispose?.()).not.toThrow();
});
