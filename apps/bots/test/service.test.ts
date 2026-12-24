import { pino } from 'pino';
import type { BotsPlan, BotsSyncRequest } from '@ronnage/protocol/bots-service';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config';
import type { Fleet } from '../src/fleet';
import { ServerApi, ServerApiError } from '../src/server-api';
import { createService, PLAN_LOST_MS } from '../src/service';

const TOKEN = 'test-only-service-token-0123456789abcdef';
const HASH = '0123456789abcdef';

function harness(answers: Array<() => Promise<unknown>>) {
  let clock = 0;
  const plans: BotsPlan[] = [];
  const pauses: number[] = [];
  const requests: BotsSyncRequest[] = [];
  let reported = 0;
  const fleet: Fleet = {
    apply: (plan) => void plans.push(plan),
    report: () => ({ bots: [{ slot: 0, state: 'playing' }], errors: [] }),
    reported: () => void reported++,
    stop: () => Promise.resolve(),
  };
  const service = createService({
    api: {
      sync: (request) => {
        requests.push(request);
        const next = answers.shift();
        if (answers.length === 0) service.stop();
        return (next?.() ?? Promise.reject(new ServerApiError('unreachable'))) as ReturnType<
          ServerApi['sync']
        >;
      },
    },
    fleet,
    version: '20261223.0000',
    contentHash: HASH,
    log: pino({ level: 'silent' }),
    now: () => clock,
    sleep: (ms) => {
      pauses.push(ms);
      clock += ms;
      return Promise.resolve();
    },
  });
  return { service, plans, pauses, requests, reported: () => reported };
}

const life: BotsPlan = { mode: 'life', count: 3, regions: [] };
const ok =
  (plan: BotsPlan, compatible = true) =>
  () =>
    Promise.resolve({ compatible, pollMs: 2000, plan });
const away = () => Promise.reject(new ServerApiError('unreachable'));

describe('service loop', () => {
  it('reports its bots and applies the plan', async () => {
    const h = harness([ok(life), ok({ mode: 'off', count: 0 })]);
    await h.service.run();
    expect(h.plans).toEqual([life, { mode: 'off', count: 0 }]);
    expect(h.pauses).toEqual([2000, 2000]);
    expect(h.reported()).toBe(2);
    expect(h.requests[0]).toMatchObject({
      contentHash: HASH,
      bots: [{ slot: 0, state: 'playing' }],
    });
    expect(h.requests[1]?.instance).toBe(h.requests[0]?.instance);
  });

  it('keeps the plan through a short absence of the server and drops it after a long one', async () => {
    const h = harness([ok(life), away, away, away, away, away, away, away]);
    await h.service.run();
    expect(h.pauses).toEqual([2000, 4000, 8000, 15000, 15000, 15000, 15000, 15000]);
    expect(h.plans[0]).toEqual(life);
    expect(h.plans.slice(1).every((plan) => plan.mode === 'off')).toBe(true);
    // The first call after PLAN_LOST_MS without an answer: 2 + 4 + 8 + 15 + 15 + 15 = 59 s, then 74 s.
    expect(h.plans).toHaveLength(2);
    expect(PLAN_LOST_MS).toBe(60_000);
  });

  it('an outdated service plays nobody, whatever the plan says', async () => {
    const h = harness([ok(life, false)]);
    await h.service.run();
    expect(h.plans).toEqual([{ mode: 'off', count: 0 }]);
  });
});

describe('client of the internal API', () => {
  it('sends the token, checks the answer and never repeats the token in an error', async () => {
    const calls: Array<[string, RequestInit]> = [];
    const reply = (status: number, body: unknown) => (url: string, init: RequestInit) => {
      calls.push([url, init]);
      return Promise.resolve(new Response(JSON.stringify(body), { status }));
    };
    const url = 'http://server-bots:9465';
    await expect(
      new ServerApi(url, TOKEN, reply(409, { error: 'not_wanted' })).session(3),
    ).rejects.toMatchObject({ error: 'not_wanted', message: 'not_wanted' });
    await expect(
      new ServerApi(url, TOKEN, reply(200, { nonsense: true })).session(3),
    ).rejects.toMatchObject({ error: 'invalid_answer' });
    expect(calls[0]?.[0]).toBe('http://server-bots:9465/internal/bots/v1/session');
    expect(calls[0]?.[1]).toMatchObject({
      method: 'POST',
      body: '{"slot":3}',
      headers: { authorization: `Bearer ${TOKEN}` },
    });
    const refused = () => Promise.reject(new Error(`connect failed ${TOKEN}`));
    await expect(new ServerApi(url, TOKEN, refused).session(1)).rejects.toThrow('unreachable');
  });
});

describe('configuration', () => {
  it('needs the token and does not print a wrong one', () => {
    expect(() => loadConfig({})).toThrow(/BOTS_SERVICE_TOKEN/);
    let message = '';
    try {
      loadConfig({ BOTS_SERVICE_TOKEN: 'too-short-secret' });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toMatch(/at least 32 characters/);
    expect(message).not.toContain('too-short-secret');
    expect(loadConfig({ BOTS_SERVICE_TOKEN: TOKEN, BOTS_GAME_URL: 'http://client:8080/' })).toEqual(
      expect.objectContaining({ BOTS_GAME_URL: 'http://client:8080', BOTS_HEALTH_PORT: 9466 }),
    );
  });
});
