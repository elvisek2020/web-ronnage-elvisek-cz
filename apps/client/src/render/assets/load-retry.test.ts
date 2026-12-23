import { describe, expect, it, vi } from 'vitest';
import { classifyFailure, loadWithRetry, RETRY_DELAYS_MS, type LoadFailure } from './load-retry';

const answer = (status: number) => (() => Promise.resolve({ ok: status < 400, status })) as never;
const offline = (() => Promise.reject(new TypeError('Load failed'))) as never;

describe('classifyFailure', () => {
  it('reads the status of a failed fetch without asking again', async () => {
    const failed = (status: number) => Object.assign(new Error('http'), { response: { status } });
    expect(await classifyFailure(failed(404), '/a', offline)).toBe('gone');
    expect(await classifyFailure(failed(502), '/a', answer(200))).toBe('down');
    expect(await classifyFailure(failed(429), '/a', answer(200))).toBe('down');
  });

  it('asks the server when the error does not say (network, <img>, a parse error)', async () => {
    const error = new TypeError('Failed to fetch');
    expect(await classifyFailure(error, '/a', offline)).toBe('down');
    expect(await classifyFailure(error, '/a', answer(503))).toBe('down');
    expect(await classifyFailure(error, '/a', answer(404))).toBe('gone');
    expect(await classifyFailure({ type: 'error' }, '/a', answer(200))).toBe('broken');
  });

  it('does not wait for a file that only this browser blocks', async () => {
    const blocked = ((url: string) =>
      url === '/a'
        ? Promise.reject(new TypeError('blocked'))
        : Promise.resolve({ ok: true })) as never;
    expect(await classifyFailure(new TypeError('Load failed'), '/a', blocked)).toBe('broken');
  });
});

describe('loadWithRetry', () => {
  function setup(failures: LoadFailure[]) {
    const waits: number[] = [];
    let calls = 0;
    const result = loadWithRetry(
      '/a',
      () => {
        calls += 1;
        return failures.length > 0 ? Promise.reject(new Error('no')) : Promise.resolve('ok');
      },
      {
        classify: () => Promise.resolve(failures.shift() ?? 'gone'),
        wait: (ms) => {
          waits.push(ms);
          return Promise.resolve();
        },
        wanted: () => true,
      },
    );
    return { result, waits, calls: () => calls };
  }

  it('repeats a failed download with growing waits until it works', async () => {
    const { result, waits, calls } = setup(Array.from({ length: 6 }, () => 'down' as const));
    await expect(result).resolves.toBe('ok');
    expect(calls()).toBe(7);
    expect(waits).toEqual([...RETRY_DELAYS_MS, 30_000]);
  });

  it('gives up on a missing file at once and on a broken one after the third try', async () => {
    const gone = setup(['gone', 'gone']);
    await expect(gone.result).rejects.toThrow('no');
    expect(gone.calls()).toBe(1);
    const broken = setup(['broken', 'broken', 'broken']);
    await expect(broken.result).rejects.toThrow('no');
    expect(broken.calls()).toBe(3);
  });

  it('stops when nobody wants the file any more', async () => {
    const load = vi.fn(() => Promise.reject(new Error('no')));
    let wanted = true;
    await expect(
      loadWithRetry('/a', load, {
        classify: () => Promise.resolve('down'),
        wait: () => {
          wanted = false;
          return Promise.resolve();
        },
        wanted: () => wanted,
      }),
    ).rejects.toThrow('no');
    expect(load).toHaveBeenCalledTimes(1);
  });
});
