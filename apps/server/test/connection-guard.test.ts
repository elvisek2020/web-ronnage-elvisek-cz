/**
 * The guard of the connections (rooms/connection-guard.ts) with the real Colyseus and bare websockets, because the SDK
 * always confirms and always reads. It also fails when a new Colyseus renames what the guard touches.
 */
import { createRequire } from 'node:module';
import { type Client, logger } from '@colyseus/core';
import { PROTOCOL_VERSION, ZONE_ROOM_NAME } from '@ronnage/protocol';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { CharacterRecord } from '../src/characters/types';
import { CONFIRM_DEADLINE_MS, heldBytes, MAX_HELD_BYTES } from '../src/rooms/connection-guard';
import type { ZoneRoom } from '../src/rooms/ZoneRoom';
import { testDeps } from './fixtures';
import { counterValue, eventually, type RoomHarness, startRoomServer } from './support-room';

/** What the test uses of `ws`, a dependency of Colyseus and not of the server. */
interface Socket {
  on(event: 'message', listener: (frame: Buffer) => void): void;
  on(event: 'error' | 'close', listener: () => void): void;
  send(frame: Buffer): void;
  pong(): void;
  pause(): void;
  resume(): void;
  close(): void;
}
const { WebSocket } = createRequire(
  createRequire(import.meta.url).resolve('@colyseus/ws-transport'),
)('ws') as { WebSocket: new (address: string) => Socket };

const JOIN_ROOM = 10;
const ROOM_DATA = 13;
const ROOM_DATA_BYTES = 17;
const PING = 18;
const ROOM_REQUEST = 21;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface Seat {
  processId: string;
  roomId: string;
  sessionId: string;
}

let h: RoomHarness;
let base = '';

beforeAll(async () => {
  h = await startRoomServer(({ tokens, characters }) =>
    testDeps({ tokens, characters, reconnectWindowS: 20 }),
  );
  base = `127.0.0.1:${(h.colyseus.server as unknown as { port: number }).port}`;
});
afterAll(() => h.colyseus.shutdown());

/** A connection made of single frames. */
class Bare {
  readonly frames: Buffer[] = [];
  closed = false;

  private constructor(
    readonly socket: Socket,
    readonly seat: Seat,
    readonly character: CharacterRecord,
  ) {
    socket.on('message', (frame: Buffer) => this.frames.push(frame));
    socket.on('error', () => {});
    socket.on('close', () => (this.closed = true));
  }

  static async open(
    path: string,
    options: object,
    character: CharacterRecord,
    query = '',
  ): Promise<Bare> {
    const answer = await fetch(`http://${base}/matchmake/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(options),
    });
    const seat = (await answer.json()) as Seat;
    expect(seat.sessionId, JSON.stringify(seat)).toBeTypeOf('string');
    const { processId, roomId, sessionId } = seat;
    const bare = new Bare(
      new WebSocket(`ws://${base}/${processId}/${roomId}?sessionId=${sessionId}${query}`),
      seat,
      character,
    );
    await eventually(() => expect(bare.first(JOIN_ROOM)).toBeDefined());
    return bare;
  }

  static join(character = h.characters.add()): Promise<Bare> {
    const accessToken = h.tokens.issue(character.accountId);
    const options = { protocolVersion: PROTOCOL_VERSION, accessToken, characterId: character.id };
    return Bare.open(`joinOrCreate/${ZONE_ROOM_NAME}`, options, character);
  }

  /** The way back after a lost connection: the token of the answer to the join, one byte of length before it. */
  back(): Promise<Bare> {
    const frame = this.first(JOIN_ROOM)!;
    const reconnectionToken = frame.toString('utf8', 2, 2 + frame[1]!);
    return Bare.open(
      `reconnect/${this.seat.roomId}`,
      { reconnectionToken },
      this.character,
      `&reconnectionToken=${reconnectionToken}`,
    );
  }

  first(code: number): Buffer | undefined {
    return this.frames.find((frame) => frame[0] === code);
  }

  confirm(): void {
    this.socket.send(Buffer.from([JOIN_ROOM]));
  }

  /** Reads nothing more. The heartbeat of Colyseus ends a client without a pong: this one sends them unasked. */
  stopReading(): () => void {
    this.socket.pause();
    const pongs = setInterval(() => this.socket.pong(), 1000);
    return () => {
      clearInterval(pongs);
      this.socket.resume();
    };
  }

  /** The same connection on the server. */
  get client(): Client | undefined {
    const room = h.colyseus.getRoomById(this.seat.roomId) as unknown as ZoneRoom;
    return room.clients.get(this.seat.sessionId);
  }
}

const cuts = (reason: string) => counterValue(h.deps.metrics.connections.cuts, { reason });
const isPresent = ({ character, seat }: Bare) =>
  (h.colyseus.getRoomById(seat.roomId) as unknown as ZoneRoom).isCharacterPresent(character.id);

describe('a client that never confirms its join', () => {
  it('is ended after the deadline and its character leaves', async () => {
    const bare = await Bare.join();
    const before = await cuts('unconfirmed');
    await sleep(CONFIRM_DEADLINE_MS - 2000);
    expect(bare.closed).toBe(false);
    await eventually(() => expect(bare.closed).toBe(true));
    expect(await cuts('unconfirmed')).toBe(before + 1);
    await eventually(() => expect(isPresent(bare)).toBe(false));
  });

  it('is ended sooner when too much waits for it', async () => {
    const bare = await Bare.join();
    const before = await cuts('held_bytes');
    const answer = Buffer.alloc(4000);
    const count = Math.ceil(MAX_HELD_BYTES / answer.length);
    for (let n = 0; n < count; n++) bare.client!.sendBytes('x', answer);
    expect(heldBytes(bare.client!)).toBeGreaterThan(MAX_HELD_BYTES);
    await eventually(() => expect(bare.closed).toBe(true), 3000);
    expect(await cuts('held_bytes')).toBe(before + 1);
  });
});

describe('a client that confirms and stops reading', () => {
  it('is ended although it answers the heartbeat, and may come back like after any lost connection', async () => {
    const bare = await Bare.join();
    bare.confirm();
    await eventually(() => expect(bare.client?.state).toBe(1));
    const before = await cuts('held_bytes');
    const resume = bare.stopReading();
    const { client } = bare;
    // More than the buffers of the system take on the way.
    const answer = Buffer.alloc(1024 * 1024);
    for (let n = 0; n < 16; n++) client!.sendBytes('x', answer);
    expect(heldBytes(client!)).toBeGreaterThan(MAX_HELD_BYTES);
    await eventually(async () => expect(await cuts('held_bytes')).toBe(before + 1), 3000);
    await eventually(() => expect(bare.client).toBeUndefined());
    // The character waits for its player.
    expect(isPresent(bare)).toBe(true);

    const again = await bare.back();
    again.confirm();
    await eventually(() => expect(again.client?.state).toBe(1));
    expect(again.seat.sessionId).toBe(bare.seat.sessionId);
    await sleep(2500);
    expect(again.closed).toBe(false);
    expect(await cuts('held_bytes')).toBe(before + 1);
    resume();
    again.socket.close();
  });
});

describe('a client that takes no answers to its pings', () => {
  it('is ended by the memory they cost, not by their three bytes', async () => {
    const bare = await Bare.join();
    bare.confirm();
    await eventually(() => expect(bare.client?.state).toBe(1));
    const before = await cuts('held_bytes');
    const { client } = bare;
    // Held in the process, whatever the buffers of the system would take.
    client!.cork!();
    for (let n = 0; n < 10_000; n++) client!.raw(Buffer.from([PING]));
    expect((client!.ref as unknown as { bufferedAmount: number }).bufferedAmount).toBeLessThan(200_000); // prettier-ignore
    expect(heldBytes(client!)).toBeGreaterThan(MAX_HELD_BYTES);
    await eventually(() => expect(bare.closed).toBe(true), 3000);
    expect(await cuts('held_bytes')).toBe(before + 1);
  });
});

describe('an ordinary client', () => {
  it('stays through a slow confirmation, latency and 15 s without reading', async () => {
    const bare = await Bare.join();
    await sleep(3000);
    bare.confirm();
    await eventually(() => expect(bare.client?.state).toBe(1));
    const resume = bare.stopReading();
    let most = 0;
    for (const end = Date.now() + 15_000; Date.now() < end; await sleep(200)) {
      most = Math.max(most, heldBytes(bare.client!));
    }
    resume();
    expect(most).toBeLessThan(MAX_HELD_BYTES / 10);
    const seen = bare.frames.length;
    bare.socket.send(Buffer.from([PING]));
    await eventually(() => expect(bare.frames.slice(seen).some(([code]) => code === PING)).toBe(true)); // prettier-ignore
    expect(bare.closed).toBe(false);
    bare.socket.close();
  });
});

describe('frames the game does not have', () => {
  it.each([
    ['a request', ROOM_REQUEST],
    ['a request with a modifier bit', ROOM_REQUEST | 0x40],
    ['raw bytes', ROOM_DATA_BYTES],
  ])('%s ends the connection, many of them are one line and one answer less', async (_, code) => {
    const bare = await Bare.join();
    bare.confirm();
    await eventually(() => expect(bare.client?.state).toBe(1));
    const before = await cuts('unused_frame');
    // Type `aa`, then something that is no msgpack.
    const frame = Buffer.from([code, 1, 0xa2, 0x61, 0x61, 0xdc, 0xff, 0xff]);
    for (let n = 0; n < 50; n++) bare.socket.send(frame);
    await eventually(() => expect(bare.closed).toBe(true));
    expect(await cuts('unused_frame')).toBe(before + 1);
    expect(bare.first(22)).toBeUndefined();
  });

  it('a broken message is one line in the log, whatever comes after it', async () => {
    const bare = await Bare.join();
    bare.confirm();
    await eventually(() => expect(bare.client?.state).toBe(1));
    const lines = vi.spyOn(logger, 'error');
    // Type `a`, then something that is no msgpack.
    const frame = Buffer.from([ROOM_DATA, 0xa1, 0x61, 0xdc, 0xff, 0xff]);
    for (let n = 0; n < 50; n++) bare.socket.send(frame);
    await eventually(() => expect(bare.closed).toBe(true));
    expect(lines).toHaveBeenCalledTimes(1);
    lines.mockRestore();
  });

  it('an ordinary message passes', async () => {
    const bare = await Bare.join();
    bare.confirm();
    await eventually(() => expect(bare.client?.state).toBe(1));
    const before = Number(await counterValue(h.deps.metrics.msgsIn));
    // `respawn {}`: a string of 7 characters and an empty map.
    bare.socket.send(
      Buffer.concat([Buffer.from([ROOM_DATA, 0xa7]), Buffer.from('respawn'), Buffer.from([0x80])]),
    );
    await eventually(async () => expect(await counterValue(h.deps.metrics.msgsIn)).toBe(before + 1)); // prettier-ignore
    expect(bare.closed).toBe(false);
    bare.socket.close();
  });
});

// The last one: the clock of the room stays ahead.
describe('a process that stood still', () => {
  it('does not end a client whose confirmation it could not read', async () => {
    const bare = await Bare.join();
    const before = await cuts('unconfirmed');
    await sleep(1500);
    const real = performance.now.bind(performance);
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => real() + 20_000);
    await sleep(3000);
    expect(clock).toHaveBeenCalled();
    expect(bare.closed).toBe(false);
    bare.confirm();
    await eventually(() => expect(bare.client?.state).toBe(1));
    expect(await cuts('unconfirmed')).toBe(before);
    bare.socket.close();
  });
});
