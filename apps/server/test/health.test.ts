/** Security review 2026-12-27, ucty-5: `/health` is open to anybody, so it must not cost the game a database query per request. */
import type { Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import { createHealthHandler } from '../src/health';

function setup() {
  let nowMs = 5000;
  const answers: ((isUp: boolean) => void)[] = [];
  const pingDb = vi.fn(() => new Promise<boolean>((resolve) => answers.push(resolve)));
  const handler = createHealthHandler({ version: '1', pingDb, now: () => nowMs });
  const ask = async () => {
    let status = 0;
    const res = {
      status: (code: number) => {
        status = code;
        return res;
      },
      set: () => res,
      json: () => res,
    };
    await handler({} as Request, res as unknown as Response);
    return status;
  };
  return { ask, pingDb, answers, advance: (ms: number) => (nowMs += ms) };
}

describe('GET /health', () => {
  it('shares one running ping, however long it takes', async () => {
    const { ask, pingDb, answers, advance } = setup();
    const first = Array.from({ length: 50 }, ask);
    advance(1900);
    const later = Array.from({ length: 50 }, ask);
    expect(pingDb).toHaveBeenCalledTimes(1);
    answers[0]?.(true);
    expect(new Set(await Promise.all([...first, ...later]))).toEqual(new Set([200]));
  });

  it('answers from the last result for a second, then asks again', async () => {
    const { ask, pingDb, answers, advance } = setup();
    const up = ask();
    answers[0]?.(true);
    expect(await up).toBe(200);
    advance(999);
    const soon = ask();
    expect(pingDb).toHaveBeenCalledTimes(1);
    expect(await soon).toBe(200);
    advance(1);
    const down = ask();
    expect(pingDb).toHaveBeenCalledTimes(2);
    answers[1]?.(false);
    expect(await down).toBe(503);
    expect(await ask()).toBe(503);
  });
});
