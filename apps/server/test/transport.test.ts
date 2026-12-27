/** The websockets before a room takes them (src/transport.ts) and the start on a taken port, with the real Colyseus. */
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { Room, Server } from '@colyseus/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listen } from '../src/app';
import { createMetrics } from '../src/metrics';
import { GameTransport, isRoomAddress } from '../src/transport';
import { counterValue, eventually } from './support-room';

/** `ws` is a dependency of Colyseus, not of the server. */
interface Socket {
  on(event: 'message', listener: (frame: Buffer) => void): void;
  on(event: 'error' | 'close', listener: () => void): void;
  on(event: 'unexpected-response', listener: (_: unknown, answer: { statusCode: number }) => void): void; // prettier-ignore
  send(frame: Buffer): void;
}
const { WebSocket } = createRequire(
  createRequire(import.meta.url).resolve('@colyseus/ws-transport'),
)('ws') as { WebSocket: new (address: string) => Socket };

class Hall extends Room {}

const metrics = createMetrics();
const DEADLINE_MS = 1000;
const server = new Server({
  transport: new GameTransport(metrics, DEADLINE_MS),
  greet: false,
  gracefullyShutdown: false,
});
let base = '';

beforeAll(async () => {
  server.define('hall', Hall);
  await listen(server, 0, '127.0.0.1');
  base = `127.0.0.1:${(server.transport.server!.address() as AddressInfo).port}`;
});
afterAll(() => server.gracefullyShutdown(false));

/** The status that refused the handshake, or 101. */
const statusOf = (path: string) =>
  new Promise<number>((resolve) => {
    const socket = new WebSocket(`ws://${base}${path}`);
    socket.on('error', () => {});
    socket.on('unexpected-response', (_, { statusCode }) => resolve(statusCode));
    socket.on('close', () => resolve(101));
  });

describe('an address without a room', () => {
  it.each([
    ['/process_1/room-2?sessionId=a', true],
    ['/process/room?sessionId=a&reconnectionToken=b', true],
    ['/', false],
    [undefined, false],
    ['/?sessionId=a', false],
    ['/room?sessionId=a', false],
    ['/process/room', false],
    ['/process/room?sessionId=', false],
    ['/process/room/?sessionId=a', false],
    ['a:99999/process/room?sessionId=a', false],
  ])('%s: %s', (address, taken) => expect(isRoomAddress(address)).toBe(taken));

  it('is refused before the handshake', async () => {
    expect(await statusOf('/')).toBe(400);
    expect(await statusOf('/process/room')).toBe(400);
    // Colyseus answers this one itself: the seat does not exist.
    expect(await statusOf('/process/room?sessionId=a')).toBe(101);
  });
});

describe('connections no room took', () => {
  it('end after the deadline, the one in the room stays', async () => {
    const answer = await fetch(`http://${base}/matchmake/joinOrCreate/hall`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    const { processId, roomId, sessionId } = (await answer.json()) as Record<string, string>;
    const address = `ws://${base}/${processId}/${roomId}?sessionId=${sessionId}`;
    const player = new WebSocket(address);
    let left = false;
    player.on('close', () => (left = true));
    const joined = await new Promise<Buffer>((resolve) => player.on('message', resolve));
    player.send(Buffer.from([10]));
    const token = joined.toString('utf8', 2, 2 + joined[1]!);

    // The token of a connection that still lives: Colyseus ends only the last of them, after 15 s.
    let ended = 0;
    for (let n = 0; n < 20; n++) {
      const socket = new WebSocket(`${address}&reconnectionToken=${token}`);
      socket.on('error', () => {});
      socket.on('close', () => ended++);
    }
    await eventually(() => expect(ended).toBe(20), DEADLINE_MS + 3000);
    expect(await counterValue(metrics.connections.cuts, { reason: 'not_joined' })).toBe(20);
    expect(left).toBe(false);
  });
});

describe('listen', () => {
  it('fails when the port is taken', async () => {
    const other = createServer();
    await new Promise<void>((resolve) => other.listen(0, '127.0.0.1', resolve));
    const { port } = other.address() as AddressInfo;
    const late = new Server({
      transport: new GameTransport(metrics),
      greet: false,
      gracefullyShutdown: false,
    });
    await expect(listen(late, port, '127.0.0.1')).rejects.toMatchObject({ code: 'EADDRINUSE' });
    other.close();
  });
});
