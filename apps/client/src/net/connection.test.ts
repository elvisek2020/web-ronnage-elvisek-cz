import {
  COLYSEUS_PATH_PREFIX,
  ERROR_CODES,
  PROTOCOL_VERSION,
  ZONE_ROOM_NAME,
} from '@ronnage/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ZoneConnection,
  colyseusEndpoint,
  retryDelayMs,
  type ClientLike,
  type ConnectionStatus,
  type RoomLike,
} from './connection';
import { SERVER_UNAVAILABLE_KEY } from './errors';

type Handler = (payload: unknown) => void;
type CodeHandler = (code: number) => void;

class FakeRoom implements RoomLike {
  readonly messages = new Map<string, Handler>();
  leaveHandler: CodeHandler = () => {};
  dropHandler: CodeHandler = () => {};
  reconnectHandler: () => void = () => {};
  leave = vi.fn(() => Promise.resolve(4000));

  onMessage<T>(type: string, callback: (payload: T) => void): void {
    this.messages.set(type, callback as Handler);
  }
  onLeave(callback: CodeHandler): void {
    this.leaveHandler = callback;
  }
  onDrop(callback: CodeHandler): void {
    this.dropHandler = callback;
  }
  onReconnect(callback: () => void): void {
    this.reconnectHandler = callback;
  }
  emit(type: string, payload: unknown): void {
    this.messages.get(type)?.(payload);
  }
}

// Settles pending promises (join results) without firing retry timers.
const flush = () => vi.advanceTimersByTimeAsync(0);
const codeError = (code: unknown) => Object.assign(new Error('rejected'), { code });

function setup(...results: Array<FakeRoom | Error>) {
  const statuses: ConnectionStatus[] = [];
  const joinOrCreate = vi.fn<ClientLike['joinOrCreate']>(() => {
    const next = results.shift();
    if (!next) return new Promise(() => {});
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  });
  const connection = new ZoneConnection({
    endpoint: 'http://game.test/ws',
    onStatus: (status) => statuses.push(status),
    createClient: () => ({ joinOrCreate }),
    random: () => 1,
  });
  return { connection, statuses, joinOrCreate };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('ZoneConnection', () => {
  it('joins the zone room with the protocol version', async () => {
    const room = new FakeRoom();
    const { connection, statuses, joinOrCreate } = setup(room);
    connection.start();
    await flush();

    expect(joinOrCreate).toHaveBeenCalledWith(ZONE_ROOM_NAME, {
      protocolVersion: PROTOCOL_VERSION,
    });
    room.emit('welcome', {
      protocolVersion: PROTOCOL_VERSION,
      serverVersion: 's1',
      tickRateHz: 10,
    });
    expect(statuses).toEqual([
      { kind: 'connecting' },
      { kind: 'connected', serverVersion: null },
      { kind: 'connected', serverVersion: 's1' },
    ]);
  });

  it('stops for good when the server rejects an outdated client', async () => {
    const { connection, statuses, joinOrCreate } = setup(
      codeError(ERROR_CODES.outdated_client.code),
    );
    connection.start();
    await vi.runAllTimersAsync();

    expect(joinOrCreate).toHaveBeenCalledTimes(1);
    expect(statuses.at(-1)).toEqual({
      kind: 'disconnected',
      errorKey: ERROR_CODES.outdated_client.i18nKey,
      retryInMs: null,
    });
  });

  it('retries with backoff when the server is unreachable', async () => {
    const room = new FakeRoom();
    const { connection, statuses, joinOrCreate } = setup(codeError(502), codeError(502), room);
    connection.start();
    await flush();
    expect(statuses.at(-1)).toEqual({
      kind: 'disconnected',
      errorKey: SERVER_UNAVAILABLE_KEY,
      retryInMs: 1_000,
    });

    await vi.advanceTimersByTimeAsync(1_000);
    expect(statuses.at(-1)).toMatchObject({ kind: 'disconnected', retryInMs: 2_000 });

    await vi.advanceTimersByTimeAsync(2_000);
    expect(joinOrCreate).toHaveBeenCalledTimes(3);
    expect(statuses.at(-1)).toEqual({ kind: 'connected', serverVersion: null });
  });

  it('rejoins after losing the room and reports a kick reason sent by the server', async () => {
    const first = new FakeRoom();
    const second = new FakeRoom();
    const { connection, statuses, joinOrCreate } = setup(first, second);
    connection.start();
    await flush();

    first.dropHandler(1006);
    expect(statuses.at(-1)).toEqual({ kind: 'connecting' });
    first.emit('error', ERROR_CODES.server_error);
    first.leaveHandler(4002);
    expect(statuses.at(-1)).toMatchObject({
      kind: 'disconnected',
      errorKey: ERROR_CODES.server_error.i18nKey,
    });

    await vi.runAllTimersAsync();
    expect(joinOrCreate).toHaveBeenCalledTimes(2);
    expect(statuses.at(-1)).toEqual({ kind: 'connected', serverVersion: null });
  });

  it('leaves the room and cancels retries on stop', async () => {
    const room = new FakeRoom();
    const { connection, statuses } = setup(room);
    connection.start();
    await flush();
    await connection.stop();

    expect(room.leave).toHaveBeenCalledWith(true);
    room.leaveHandler(4000);
    expect(statuses.at(-1)).toEqual({ kind: 'connected', serverVersion: null });
  });
});

describe('retryDelayMs', () => {
  it('leaves a room whose join resolves after stop() + start() (no ghost seat)', async () => {
    const stale = new FakeRoom();
    const current = new FakeRoom();
    let resolveStale: (room: RoomLike) => void = () => {};
    const joinOrCreate = vi
      .fn<ClientLike['joinOrCreate']>()
      .mockImplementationOnce(() => new Promise((resolve) => (resolveStale = resolve)))
      .mockImplementationOnce(() => Promise.resolve(current));
    const statuses: ConnectionStatus[] = [];
    const connection = new ZoneConnection({
      endpoint: 'http://game.test/ws',
      onStatus: (status) => statuses.push(status),
      createClient: () => ({ joinOrCreate }),
      random: () => 1,
    });

    connection.start();
    await connection.stop();
    connection.start();
    await flush();
    resolveStale(stale);
    await flush();

    expect(joinOrCreate).toHaveBeenCalledTimes(2);
    expect(stale.leave).toHaveBeenCalledWith(true);
    expect(current.leave).not.toHaveBeenCalled();
    // The stale room's events are ignored; the current room is the one being watched.
    stale.leaveHandler(1006);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(joinOrCreate).toHaveBeenCalledTimes(2);
    await connection.stop();
    expect(current.leave).toHaveBeenCalledWith(true);
  });

  it('ignores a failed join from an ended generation (single retry loop)', async () => {
    let rejectStale: (error: Error) => void = () => {};
    const current = new FakeRoom();
    const joinOrCreate = vi
      .fn<ClientLike['joinOrCreate']>()
      .mockImplementationOnce(() => new Promise((_resolve, reject) => (rejectStale = reject)))
      .mockImplementationOnce(() => Promise.resolve(current));
    const connection = new ZoneConnection({
      endpoint: 'http://game.test/ws',
      onStatus: () => {},
      createClient: () => ({ joinOrCreate }),
      random: () => 1,
    });

    connection.start();
    await connection.stop();
    connection.start();
    await flush();
    rejectStale(codeError(undefined));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(joinOrCreate).toHaveBeenCalledTimes(2);
    await connection.stop();
  });

  it('doubles up to the cap and applies jitter', () => {
    expect(retryDelayMs(0, () => 1)).toBe(1_000);
    expect(retryDelayMs(3, () => 1)).toBe(8_000);
    expect(retryDelayMs(10, () => 1)).toBe(15_000);
    expect(retryDelayMs(0, () => 0)).toBe(500);
  });
});

describe('colyseusEndpoint', () => {
  it('appends the proxy path prefix to the page origin', () => {
    expect(colyseusEndpoint('https://ronnage.example')).toBe(
      `https://ronnage.example${COLYSEUS_PATH_PREFIX}`,
    );
  });
});
