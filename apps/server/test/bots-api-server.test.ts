/** M4.19 (docs/milestones/M4.19.md §3): the internal listener of the bots over real HTTP. */
import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import { type AddressInfo, connect } from 'node:net';
import { PROTOCOL_VERSION } from '@ronnage/protocol';
import {
  BOTS_API_LIMITS,
  BOTS_API_ROUTES,
  type BotsSyncRequest,
  BotsSyncResponseSchema,
  BotsSessionResponseSchema,
} from '@ronnage/protocol/bots-service';
import { pino } from 'pino';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createBotsApiServer, isOwnAddress, refuseOnAddress } from '../src/bots';
import { createMetrics } from '../src/metrics';
import { FakeBotsDirector } from './support-bots';
import { counterValue } from './support-room';

const TOKEN = 'test-only-service-token-0123456789abcdef';
const SYNC: BotsSyncRequest = {
  instance: '00000000-0000-4000-8000-000000000001',
  version: '20261223.2000',
  protocolVersion: PROTOCOL_VERSION,
  contentHash: '0123456789abcdef',
  bots: [{ slot: 0, state: 'playing' }],
  errors: [],
};

let server: Server;
let base: string;
let port: number;
let director: FakeBotsDirector;
let metrics: ReturnType<typeof createMetrics>;
let logged: string;
let nowMs: number;

beforeEach(async () => {
  director = new FakeBotsDirector();
  metrics = createMetrics();
  logged = '';
  nowMs = 1_000_000;
  server = createBotsApiServer({
    director,
    token: TOKEN,
    metrics,
    logger: pino({ level: 'trace' }, { write: (line: string) => void (logged += line) }),
    now: () => nowMs,
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  ({ port } = server.address() as AddressInfo);
  base = `http://127.0.0.1:${port}`;
});
afterEach(() => {
  server.closeAllConnections();
  server.close();
});

async function post(path: string, body: unknown, authorization: string | null = `Bearer ${TOKEN}`) {
  const response = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(authorization === null ? {} : { authorization }),
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  return {
    status: response.status,
    body: await response.json(),
    headers: response.headers,
  };
}
const requests = (route: string, result: string) =>
  counterValue(metrics.bots.apiRequests, { route, result });

describe('internal API of the bots', () => {
  it('answers sync with the plan and session with a token', async () => {
    director.want({ mode: 'life', count: 2, regions: ['heath'] });
    const sync = await post(BOTS_API_ROUTES.sync, SYNC);
    expect(sync.status).toBe(200);
    expect(sync.headers.get('cache-control')).toBe('no-store');
    expect(BotsSyncResponseSchema.parse(sync.body)).toEqual({
      compatible: true,
      pollMs: 2000,
      plan: { mode: 'life', count: 2, regions: ['heath'] },
    });
    const session = {
      accessToken: 'secret-of-a-bot',
      expiresInS: 60,
      characterId: '00000000-0000-4000-8000-000000000002',
      name: 'Brodyslav',
      classId: 'class.test',
    };
    director.session = (slot) =>
      Promise.resolve(slot === 1 ? { ok: true, session } : { ok: false, error: 'not_wanted' });
    const answer = await post(BOTS_API_ROUTES.session, { slot: 1 });
    expect(BotsSessionResponseSchema.parse(answer.body)).toEqual(session);
    expect(await post(BOTS_API_ROUTES.session, { slot: 2 })).toMatchObject({
      status: 409,
      body: { error: 'not_wanted' },
    });
    expect(await requests('sync', 'ok')).toBe(1);
    expect(await requests('session', 'not_wanted')).toBe(1);
    expect(logged).not.toContain('secret-of-a-bot');
  });

  it('refuses every other token the same way, without reading the body or saying why', async () => {
    let asked = 0;
    director.sync = () => {
      asked++;
      return { compatible: true, pollMs: 2000, plan: { mode: 'off', count: 0 } };
    };
    const wrong = [
      null,
      '',
      'Bearer',
      'Bearer x',
      TOKEN,
      `Bearer ${TOKEN.slice(0, -1)}`,
      `Bearer ${TOKEN}x`,
      `Bearer ${TOKEN.toUpperCase()}`,
      `Basic ${TOKEN}`,
      `Bearer ${'x'.repeat(5000)}`,
    ];
    for (const authorization of wrong) {
      const answer = await post(BOTS_API_ROUTES.sync, 'not even json', authorization);
      expect([answer.status, answer.body]).toEqual([401, { error: 'unauthorized' }]);
    }
    expect(asked).toBe(0);
    expect(await requests('sync', 'unauthorized')).toBe(wrong.length);
    // One line a minute, never the value.
    expect(logged.trim().split('\n')).toHaveLength(1);
    expect(logged).not.toContain(TOKEN.slice(0, 12));
    nowMs += 60_000;
    await post(BOTS_API_ROUTES.sync, SYNC, 'Bearer x');
    expect(logged.trim().split('\n')).toHaveLength(2);
  });

  it('knows its two routes and POST only', async () => {
    for (const path of [
      '/',
      '/metrics',
      '/api/meta',
      `${BOTS_API_ROUTES.sync}/`,
      `${BOTS_API_ROUTES.sync}?x=1`,
    ]) {
      expect(await post(path, SYNC, null)).toMatchObject({
        status: 404,
        body: { error: 'not_found' },
      });
    }
    expect((await fetch(`${base}${BOTS_API_ROUTES.sync}`)).status).toBe(404);
    expect(await requests('other', 'not_found')).toBe(6);
  });

  it('refuses bodies that are too large, no JSON or of another shape', async () => {
    const large = 'x'.repeat(BOTS_API_LIMITS.bodyLimitBytes + 1);
    for (const body of [
      large,
      '{',
      '',
      '[]',
      { ...SYNC, extra: 1 },
      { ...SYNC, bots: [{ slot: 50, state: 'playing' }] },
    ]) {
      expect(await post(BOTS_API_ROUTES.sync, body)).toMatchObject({
        status: 400,
        body: { error: 'invalid_request' },
      });
    }
    expect(await post(BOTS_API_ROUTES.session, { slot: -1 })).toMatchObject({ status: 400 });
    expect(await post(BOTS_API_ROUTES.sync, SYNC)).toMatchObject({ status: 200 });
  });

  it('limits sessions, hides internal errors and passes „closed“ on', async () => {
    director.session = () => Promise.resolve({ ok: false, error: 'closed' });
    const session = () => post(BOTS_API_ROUTES.session, { slot: 0 });
    for (let i = 0; i < 5; i++) expect((await session()).status).toBe(503);
    expect(await session()).toMatchObject({ status: 429, body: { error: 'rate_limited' } });
    nowMs += 1000;
    director.session = () => Promise.reject(new Error('password=hunter2'));
    expect(await session()).toMatchObject({ status: 500, body: { error: 'server_error' } });
  });

  it('cuts a request that never ends', async () => {
    const socket = connect(port, '127.0.0.1');
    socket.on('error', () => {});
    await once(socket, 'connect');
    socket.write(
      `POST ${BOTS_API_ROUTES.sync} HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer ${TOKEN}\r\nContent-Length: 100\r\n\r\n{`,
    );
    const started = Date.now();
    socket.resume();
    await once(socket, 'close');
    expect(Date.now() - started).toBeLessThan(9_000);
  }, 15_000);
});

describe('the game port on the network of the bots', () => {
  it('has something to refuse only when the internal listener has an address of its own', () => {
    for (const address of ['172.20.0.3', '::ffff:172.20.0.3', 'fd00::3']) {
      expect(isOwnAddress(address), address).toBe(true);
    }
    for (const address of ['127.0.0.1', '::ffff:127.0.0.1', '::1', '0.0.0.0', '::', 'server']) {
      expect(isOwnAddress(address), address).toBe(false);
    }
  });

  it('closes connections that came in there before anything is read, and no others', async () => {
    let asked = 0;
    const game = createServer((_req, res) => {
      asked++;
      res.end('ok');
    });
    refuseOnAddress(game, '172.20.0.3');
    game.listen(0); // Dual-stack: the address arrives as ::ffff:127.0.0.1.
    await once(game, 'listening');
    const url = `http://127.0.0.1:${(game.address() as AddressInfo).port}/health`;
    const ask = () => fetch(url, { headers: { connection: 'close' } });
    expect((await ask()).status).toBe(200);
    refuseOnAddress(game, '127.0.0.1');
    await expect(ask()).rejects.toThrow();
    expect(asked).toBe(1);
    game.close();
  });
});
