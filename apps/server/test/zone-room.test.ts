import type { AddressInfo } from 'node:net';
import { boot, type ColyseusTestServer } from '@colyseus/testing';
import {
  CLIENT_MESSAGE_RATE_LIMITS,
  ERROR_CODES,
  PROTOCOL_VERSION,
  ZONE_ROOM_NAME,
  type WelcomeMessage,
} from '@ronnage/protocol';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createGameServer } from '../src/app';
import { testDeps } from './fixtures';

let dbUp = true;
const deps = testDeps({ pingDb: () => Promise.resolve(dbUp) });
let colyseus: ColyseusTestServer;
let baseUrl = '';

beforeAll(async () => {
  colyseus = await boot(createGameServer(deps));
  const { port } = colyseus.server.transport.server?.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${port}`;
});
afterEach(async () => {
  dbUp = true;
  await colyseus.cleanup();
});
afterAll(async () => {
  await colyseus.shutdown();
});

/** Joins and swallows the welcome message (tests that need it register their own listener). */
async function join() {
  const room = await colyseus.sdk.joinOrCreate(ZONE_ROOM_NAME, {
    protocolVersion: PROTOCOL_VERSION,
  });
  room.onMessage('welcome', () => {});
  return room;
}

function nextMessage<T>(
  room: { onMessage: (type: string, cb: (msg: T) => void) => unknown },
  type: string,
) {
  return new Promise<T>((resolve) => room.onMessage(type, resolve));
}

describe('ZoneRoom join', () => {
  it('accepts a client with the current protocol version', async () => {
    const room = await colyseus.sdk.joinOrCreate(ZONE_ROOM_NAME, {
      protocolVersion: PROTOCOL_VERSION,
    });
    const welcome = await nextMessage<WelcomeMessage>(room, 'welcome');
    expect(welcome).toEqual({
      protocolVersion: PROTOCOL_VERSION,
      serverVersion: deps.serverVersion,
      tickRateHz: deps.tickRateHz,
    });

    const serverRoom = colyseus.getRoomById(room.roomId);
    await room.waitForNextPatch();
    expect(room.state).toMatchObject({ zoneId: 'test_zone', playerCount: 1 });
    expect(serverRoom.clients.length).toBe(1);
    await room.leave();
  });

  it.each([
    ['an outdated protocol version', { protocolVersion: PROTOCOL_VERSION + 1 }],
    ['missing join options', {}],
  ])('rejects %s with 4001 outdated_client', async (_label, options) => {
    await expect(colyseus.sdk.joinOrCreate(ZONE_ROOM_NAME, options)).rejects.toMatchObject({
      code: ERROR_CODES.outdated_client.code,
      message: ERROR_CODES.outdated_client.i18nKey,
    });
  });

  it('answers an invalid message with invalid_message and keeps the client connected', async () => {
    const room = await join();
    const error = nextMessage(room, 'error');
    room.send('move_to', { x: 'north' });
    await expect(error).resolves.toEqual(ERROR_CODES.invalid_message);

    const unknown = nextMessage(room, 'error');
    room.send('teleport', {});
    await expect(unknown).resolves.toEqual(ERROR_CODES.invalid_message);
    expect(room.connection.isOpen).toBe(true);
    await room.leave();
  });

  it('drops messages over the per-type rate limit with rate_limited', async () => {
    const room = await join();
    const error = nextMessage(room, 'error');
    for (let i = 0; i <= CLIENT_MESSAGE_RATE_LIMITS.chat; i++) {
      room.send('chat', { channel: 'local', text: `hello ${i}` });
    }
    await expect(error).resolves.toEqual(ERROR_CODES.rate_limited);
    expect(room.connection.isOpen).toBe(true);
    await room.leave();
  });

  it('steps the sim at the configured tick rate and projects the tick', async () => {
    const room = await join();
    await vi.waitFor(
      () => expect((room.state as { tick: number }).tick).toBeGreaterThanOrEqual(2),
      {
        timeout: 2000,
        interval: 50,
      },
    );
    await room.leave();
  });
});

describe('GET /health', () => {
  it('reports ok with the app version when the database answers', async () => {
    const res = await fetch(`${baseUrl}/health`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok', version: deps.serverVersion, db: 'ok' });
  });

  it('returns 503 when the database is down', async () => {
    dbUp = false;
    const res = await fetch(`${baseUrl}/health`);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({
      status: 'degraded',
      version: deps.serverVersion,
      db: 'down',
    });
  });

  it('does not expose /metrics on the game port', async () => {
    expect((await fetch(`${baseUrl}/metrics`)).status).toBe(404);
  });
});
