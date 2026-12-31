import {
  COLYSEUS_PATH_PREFIX,
  ERROR_CODES,
  PROTOCOL_VERSION,
  SERVER_NOTICE_KEYS,
  SIT_STAND_FIRST_I18N_KEY,
  ZONE_ROOM_NAME,
  type WelcomeMessage,
} from '@ronnage/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  HANDHELD_RETRY_MS,
  MAINTENANCE_RETRY_MS,
  OWN_GHOST_MS,
  SEAT_KEPT_MS,
  SILENT_SOCKET_MS,
  ZoneConnection,
  colyseusEndpoint,
  maintenanceRetryDelayMs,
  retryDelayMs,
  toMoveRejected,
  type ClientLike,
  type ConnectionEnd,
  type ConnectionOptions,
  type ConnectionStatus,
  type JoinCredentials,
  type RoomLike,
} from './connection';
import { on, type MessageRoutes } from '../host/messages';
import { WorldHost } from '../host/world-host';
import { SIT_STAND_FIRST_KEY, standFirstNotice } from '../ui/rest-model';
import { SERVER_UNAVAILABLE_KEY } from './errors';
import { toEventProgress, toEventReward, toEventState } from './event-messages';
import { toDiscoveries, toDiscoveryFound, toTravelRejected, toTravelState } from './world-messages';

type Handler = (payload: unknown) => void;
type CodeHandler = (code: number) => void;

class FakeRoom implements RoomLike {
  readonly messages = new Map<string, Handler>();
  leaveHandler: CodeHandler = () => {};
  dropHandler: CodeHandler = () => {};
  reconnectHandler: () => void = () => {};
  leave = vi.fn(() => Promise.resolve(4000));
  send = vi.fn<(type: string, payload?: unknown) => void>();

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

const CHARACTER_ID = '6f1c2a5e-3b7d-4c1a-9e2f-8a4b5c6d7e8f';
const WELCOME: WelcomeMessage = {
  protocolVersion: PROTOCOL_VERSION,
  serverVersion: 's1',
  tickRateHz: 10,
  playerSpeedMps: 5,
  runFactor: 1.4,
  zone: {
    id: 'zone.test',
    nameKey: 'zone.test.name',
    width: 100,
    depth: 80,
    spawnX: 50,
    spawnZ: 40,
  },
};

// Settles pending promises (join results) without firing retry timers.
const flush = () => vi.advanceTimersByTimeAsync(0);
const codeError = (code: unknown) => Object.assign(new Error('rejected'), { code });

function setup(
  results: Array<FakeRoom | Error>,
  overrides: Partial<ConnectionOptions> & { tokens?: string[] } = {},
) {
  const statuses: ConnectionStatus[] = [];
  const ends: ConnectionEnd[] = [];
  const rooms: Array<RoomLike | null> = [];
  const tokens = overrides.tokens ?? ['token-1', 'token-2', 'token-3'];
  let token = tokens[0] ?? '';
  const joinOrCreate = vi.fn<ClientLike['joinOrCreate']>(() => {
    const next = results.shift();
    if (!next) return new Promise(() => {});
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  });
  const credentials = vi.fn<ConnectionOptions['credentials']>(() =>
    Promise.resolve<JoinCredentials>({ accessToken: token, characterId: CHARACTER_ID }),
  );
  const refreshCredentials = vi.fn(() => {
    token = tokens[tokens.indexOf(token) + 1] ?? token;
    return Promise.resolve(true);
  });
  const onWelcome = vi.fn();
  const onSelf = vi.fn();
  const connection = new ZoneConnection({
    endpoint: 'http://game.test/ws',
    credentials,
    refreshCredentials,
    onStatus: (status) => statuses.push(status),
    onEnd: (end) => ends.push(end),
    onRoom: (room) => rooms.push(room),
    onWelcome,
    onSelf,
    createClient: () => ({ joinOrCreate }),
    random: () => 1,
    ...overrides,
  });
  return {
    connection,
    statuses,
    ends,
    rooms,
    joinOrCreate,
    credentials,
    refreshCredentials,
    onWelcome,
    onSelf,
  };
}

/** What the host of the features gives to the connection. */
const routesOf = (messages: MessageRoutes) =>
  new WorldHost([{ id: 'feature', part: { messages } }], {} as never, vi.fn()).routes;

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('ZoneConnection', () => {
  it('joins with the protocol version, access token and character id', async () => {
    const room = new FakeRoom();
    const { connection, statuses, joinOrCreate, rooms, onWelcome, onSelf } = setup([room]);
    connection.start();
    await flush();

    expect(joinOrCreate).toHaveBeenCalledWith(ZONE_ROOM_NAME, {
      protocolVersion: PROTOCOL_VERSION,
      accessToken: 'token-1',
      characterId: CHARACTER_ID,
    });
    expect(rooms).toEqual([room]);
    room.emit('welcome', WELCOME);
    room.emit('self', { entityId: 7 });
    expect(onWelcome).toHaveBeenCalledWith(WELCOME);
    expect(onSelf).toHaveBeenCalledWith(7);
    expect(statuses).toEqual([
      { kind: 'connecting' },
      { kind: 'connected', serverVersion: null },
      { kind: 'connected', serverVersion: 's1' },
    ]);
  });

  it('M6: sends the hash of the baked content and ends on 4001 like an outdated client', async () => {
    vi.stubGlobal('__CONTENT_HASH__', '0123456789abcdef');
    try {
      const { connection, joinOrCreate, ends } = setup([
        codeError(ERROR_CODES.outdated_client.code),
      ]);
      connection.start();
      await vi.runAllTimersAsync();
      expect(joinOrCreate).toHaveBeenCalledTimes(1);
      expect(joinOrCreate).toHaveBeenCalledWith(
        ZONE_ROOM_NAME,
        expect.objectContaining({ contentHash: '0123456789abcdef' }),
      );
      expect(ends).toEqual([{ reason: 'outdated', errorKey: ERROR_CODES.outdated_client.i18nKey }]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('asks for fresh credentials on every join attempt', async () => {
    const { connection, credentials } = setup([codeError(502), new FakeRoom()]);
    connection.start();
    await vi.runAllTimersAsync();
    expect(credentials).toHaveBeenCalledTimes(2);
  });

  it('ends as unauthorized without joining when there are no credentials', async () => {
    const { connection, ends, joinOrCreate } = setup([new FakeRoom()], {
      credentials: () => Promise.resolve(null),
    });
    connection.start();
    await flush();
    expect(joinOrCreate).not.toHaveBeenCalled();
    expect(ends).toEqual([{ reason: 'unauthorized', errorKey: ERROR_CODES.unauthorized.i18nKey }]);
    expect(connection.active).toBe(false);
  });

  it('treats a failing credentials provider as transient and retries', async () => {
    const credentials = vi
      .fn<ConnectionOptions['credentials']>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({ accessToken: 'token-1', characterId: CHARACTER_ID });
    const { connection, statuses, joinOrCreate } = setup([new FakeRoom()], { credentials });
    connection.start();
    await flush();
    expect(statuses.at(-1)).toEqual({
      kind: 'disconnected',
      errorKey: SERVER_UNAVAILABLE_KEY,
      retryInMs: 1_000,
    });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(joinOrCreate).toHaveBeenCalledTimes(1);
    expect(statuses.at(-1)).toEqual({ kind: 'connected', serverVersion: null });
  });

  it('refreshes the token once after 4004 and retries the join with the new token', async () => {
    const room = new FakeRoom();
    const { connection, joinOrCreate, refreshCredentials, ends } = setup([
      codeError(ERROR_CODES.unauthorized.code),
      room,
    ]);
    connection.start();
    await flush();

    expect(refreshCredentials).toHaveBeenCalledTimes(1);
    expect(joinOrCreate).toHaveBeenCalledTimes(2);
    expect(joinOrCreate.mock.calls[1]?.[1]).toMatchObject({ accessToken: 'token-2' });
    expect(ends).toEqual([]);
    expect(connection.active).toBe(true);
  });

  it('ends as unauthorized when the retried join is rejected with 4004 again', async () => {
    const { connection, joinOrCreate, refreshCredentials, ends, statuses } = setup([
      codeError(ERROR_CODES.unauthorized.code),
      codeError(ERROR_CODES.unauthorized.code),
      new FakeRoom(),
    ]);
    connection.start();
    await vi.runAllTimersAsync();

    expect(refreshCredentials).toHaveBeenCalledTimes(1);
    expect(joinOrCreate).toHaveBeenCalledTimes(2);
    expect(ends).toEqual([{ reason: 'unauthorized', errorKey: ERROR_CODES.unauthorized.i18nKey }]);
    expect(statuses.at(-1)).toEqual({
      kind: 'disconnected',
      errorKey: ERROR_CODES.unauthorized.i18nKey,
      retryInMs: null,
    });
  });

  it('ends as unauthorized when the token cannot be refreshed', async () => {
    const { connection, joinOrCreate, ends } = setup(
      [codeError(ERROR_CODES.unauthorized.code), new FakeRoom()],
      { refreshCredentials: () => Promise.resolve(false) },
    );
    connection.start();
    await vi.runAllTimersAsync();
    expect(joinOrCreate).toHaveBeenCalledTimes(1);
    expect(ends.map((end) => end.reason)).toEqual(['unauthorized']);
  });

  it('a token that cannot be renewed only now is no lost session: it tries again later', async () => {
    const refreshCredentials = vi
      .fn<ConnectionOptions['refreshCredentials']>()
      .mockRejectedValueOnce(new Error('503'))
      .mockResolvedValue(true);
    const { connection, joinOrCreate, ends, statuses } = setup(
      [
        codeError(ERROR_CODES.unauthorized.code),
        codeError(ERROR_CODES.unauthorized.code),
        new FakeRoom(),
      ],
      { refreshCredentials },
    );
    connection.start();
    await flush();
    expect(ends).toEqual([]);
    expect(statuses.at(-1)).toEqual({
      kind: 'disconnected',
      errorKey: SERVER_UNAVAILABLE_KEY,
      retryInMs: 1_000,
    });
    // The next try may renew once more.
    await vi.advanceTimersByTimeAsync(1_000);
    expect(joinOrCreate).toHaveBeenCalledTimes(3);
    expect(statuses.at(-1)).toEqual({ kind: 'connected', serverVersion: null });
  });

  it('a password reset elsewhere ends the running game: one try to come back, then the sign-in', async () => {
    const room = new FakeRoom();
    const { connection, ends, joinOrCreate } = setup(
      [room, codeError(ERROR_CODES.unauthorized.code), new FakeRoom()],
      { refreshCredentials: () => Promise.resolve(false) },
    );
    connection.start();
    await flush();
    room.emit('error', ERROR_CODES.unauthorized);
    room.leaveHandler(4000);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(joinOrCreate).toHaveBeenCalledTimes(2);
    expect(ends).toEqual([{ reason: 'unauthorized', errorKey: ERROR_CODES.unauthorized.i18nKey }]);
  });

  it('allows a new 4004 retry after a successful join', async () => {
    const first = new FakeRoom();
    const { connection, joinOrCreate, refreshCredentials, ends } = setup([
      codeError(ERROR_CODES.unauthorized.code),
      first,
      codeError(ERROR_CODES.unauthorized.code),
      new FakeRoom(),
    ]);
    connection.start();
    await flush();
    first.leaveHandler(1006);
    await vi.runAllTimersAsync();

    expect(refreshCredentials).toHaveBeenCalledTimes(2);
    expect(joinOrCreate).toHaveBeenCalledTimes(4);
    expect(ends).toEqual([]);
  });

  it('ends with character_not_found on 4005 (back to the character list)', async () => {
    const { connection, ends, joinOrCreate } = setup([
      codeError(ERROR_CODES.character_not_found.code),
      new FakeRoom(),
    ]);
    connection.start();
    await vi.runAllTimersAsync();
    expect(joinOrCreate).toHaveBeenCalledTimes(1);
    expect(ends).toEqual([
      { reason: 'character_not_found', errorKey: ERROR_CODES.character_not_found.i18nKey },
    ]);
  });

  it('ends with email_not_verified on 4007 without retrying (M4.1)', async () => {
    const { connection, statuses, ends, joinOrCreate, refreshCredentials } = setup([
      codeError(ERROR_CODES.email_not_verified.code),
      new FakeRoom(),
    ]);
    connection.start();
    await vi.runAllTimersAsync();
    expect(ERROR_CODES.email_not_verified.code).toBe(4007);
    expect(joinOrCreate).toHaveBeenCalledTimes(1);
    expect(refreshCredentials).not.toHaveBeenCalled();
    expect(ends).toEqual([
      { reason: 'email_not_verified', errorKey: ERROR_CODES.email_not_verified.i18nKey },
    ]);
    expect(statuses.at(-1)).toEqual({
      kind: 'disconnected',
      errorKey: ERROR_CODES.email_not_verified.i18nKey,
      retryInMs: null,
    });
  });

  it('stops for good when the server rejects an outdated client', async () => {
    const { connection, statuses, joinOrCreate, ends } = setup([
      codeError(ERROR_CODES.outdated_client.code),
    ]);
    connection.start();
    await vi.runAllTimersAsync();

    expect(joinOrCreate).toHaveBeenCalledTimes(1);
    expect(ends.map((end) => end.reason)).toEqual(['outdated']);
    expect(statuses.at(-1)).toEqual({
      kind: 'disconnected',
      errorKey: ERROR_CODES.outdated_client.i18nKey,
      retryInMs: null,
    });
  });

  it('treats a duplicate-login kick as fatal: leaves with consent and never rejoins', async () => {
    const room = new FakeRoom();
    const { connection, ends, joinOrCreate, rooms, statuses } = setup([room, new FakeRoom()]);
    connection.start();
    await flush();

    room.emit('error', ERROR_CODES.kicked_duplicate_login);
    expect(room.leave).toHaveBeenCalledWith(true);
    expect(rooms).toEqual([room, null]);
    expect(ends).toEqual([
      { reason: 'kicked_duplicate', errorKey: ERROR_CODES.kicked_duplicate_login.i18nKey },
    ]);
    expect(statuses.at(-1)).toMatchObject({ kind: 'disconnected', retryInMs: null });

    // The server then closes the socket; nothing may rejoin automatically.
    room.leaveHandler(4000);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(joinOrCreate).toHaveBeenCalledTimes(1);
    expect(ends).toHaveLength(1);

    // "Vstoupit znovu": an explicit start joins again.
    connection.start();
    await flush();
    expect(joinOrCreate).toHaveBeenCalledTimes(2);
  });

  it('marks automatic rejoins as resume; only start() joins explicitly', async () => {
    const first = new FakeRoom();
    const { connection, joinOrCreate } = setup([first, codeError(502), new FakeRoom()]);
    connection.start();
    await flush();
    expect(joinOrCreate.mock.calls[0]?.[1]).not.toHaveProperty('resume');

    // The SDK gave up reconnecting (no server error): the rejoins are automatic.
    first.leaveHandler(1006);
    await vi.runAllTimersAsync();
    expect(joinOrCreate).toHaveBeenCalledTimes(3);
    expect(joinOrCreate.mock.calls[1]?.[1]).toMatchObject({ resume: true });
    expect(joinOrCreate.mock.calls[2]?.[1]).toMatchObject({ resume: true });
  });

  it('M4.7: ends as banned when the join is refused with 4008', async () => {
    const { connection, ends, joinOrCreate } = setup([
      codeError(ERROR_CODES.banned.code),
      new FakeRoom(),
    ]);
    connection.start();
    await vi.runAllTimersAsync();
    expect(joinOrCreate).toHaveBeenCalledTimes(1);
    expect(ends).toEqual([{ reason: 'banned', errorKey: ERROR_CODES.banned.i18nKey }]);
  });

  it.each([ERROR_CODES.guest_full, ERROR_CODES.guest_closed])(
    'G1: a guest who is refused at the door ($i18nKey) is not sent back by itself',
    async ({ code, i18nKey }) => {
      const { connection, ends, joinOrCreate } = setup([codeError(code), new FakeRoom()]);
      connection.start();
      await vi.runAllTimersAsync();
      expect(joinOrCreate).toHaveBeenCalledTimes(1);
      expect(ends).toEqual([{ reason: 'kicked', errorKey: i18nKey }]);
    },
  );

  it.each([
    ['banned', ERROR_CODES.banned],
    ['kicked', ERROR_CODES.kicked],
    // G1: a guest without a place.
    ['kicked', ERROR_CODES.guest_full],
    ['kicked', ERROR_CODES.guest_closed],
    ['kicked', ERROR_CODES.guest_idle],
  ] as const)(
    'M4.7: a live %s error ends the connection at once and never rejoins',
    async (reason, error) => {
      const room = new FakeRoom();
      const { connection, ends, joinOrCreate, rooms } = setup([room, new FakeRoom()]);
      connection.start();
      await flush();

      room.emit('error', error);
      expect(room.leave).toHaveBeenCalledWith(true);
      expect(rooms).toEqual([room, null]);
      expect(ends).toEqual([{ reason, errorKey: error.i18nKey }]);

      // The server closes the socket right after the error.
      room.leaveHandler(4000);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(joinOrCreate).toHaveBeenCalledTimes(1);
      expect(ends).toHaveLength(1);
    },
  );

  it('ends as kicked_duplicate when an automatic rejoin is refused with 4006', async () => {
    const first = new FakeRoom();
    const { connection, joinOrCreate, ends } = setup([
      first,
      codeError(ERROR_CODES.kicked_duplicate_login.code),
      new FakeRoom(),
    ]);
    connection.start();
    await flush();

    first.leaveHandler(1006);
    await vi.runAllTimersAsync();
    expect(joinOrCreate).toHaveBeenCalledTimes(2);
    expect(ends).toEqual([
      { reason: 'kicked_duplicate', errorKey: ERROR_CODES.kicked_duplicate_login.i18nKey },
    ]);
  });

  it('retries with backoff when the server is unreachable', async () => {
    const room = new FakeRoom();
    const { connection, statuses, joinOrCreate } = setup([codeError(502), codeError(502), room]);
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

  it('reports SDK reconnection and rejoins after losing the room', async () => {
    const first = new FakeRoom();
    const second = new FakeRoom();
    const { connection, statuses, joinOrCreate, rooms } = setup([first, second]);
    connection.start();
    await flush();
    first.emit('welcome', WELCOME);

    first.dropHandler(1006);
    expect(statuses.at(-1)).toEqual({ kind: 'reconnecting' });
    first.reconnectHandler();
    expect(statuses.at(-1)).toEqual({ kind: 'connected', serverVersion: 's1' });

    first.dropHandler(1006);
    first.emit('error', ERROR_CODES.server_error);
    first.leaveHandler(4002);
    expect(statuses.at(-1)).toMatchObject({
      kind: 'disconnected',
      errorKey: ERROR_CODES.server_error.i18nKey,
    });
    expect(rooms).toEqual([first, null]);

    await vi.runAllTimersAsync();
    expect(joinOrCreate).toHaveBeenCalledTimes(2);
    expect(rooms).toEqual([first, null, second]);
    expect(statuses.at(-1)).toEqual({ kind: 'connected', serverVersion: 's1' });
  });

  it('does not report an earlier rate-limit or invalid-message error as the disconnect reason', async () => {
    const room = new FakeRoom();
    const { connection, statuses } = setup([room, new FakeRoom()]);
    connection.start();
    await flush();
    room.emit('welcome', WELCOME);

    room.emit('error', ERROR_CODES.rate_limited);
    room.emit('error', ERROR_CODES.invalid_message);
    room.leaveHandler(1006);
    expect(statuses.at(-1)).toMatchObject({
      kind: 'disconnected',
      errorKey: SERVER_UNAVAILABLE_KEY,
    });
  });

  it('leaves the room and cancels retries on stop', async () => {
    const room = new FakeRoom();
    const { connection, statuses, rooms } = setup([room]);
    connection.start();
    await flush();
    await connection.stop();

    expect(room.leave).toHaveBeenCalledWith(true);
    expect(rooms).toEqual([room, null]);
    room.leaveHandler(4000);
    expect(statuses.at(-1)).toEqual({ kind: 'connected', serverVersion: null });
  });

  it('leaves a room whose join resolves after stop() + start() (no ghost seat)', async () => {
    const stale = new FakeRoom();
    const current = new FakeRoom();
    let resolveStale: (room: RoomLike) => void = () => {};
    const joinOrCreate = vi
      .fn<ClientLike['joinOrCreate']>()
      .mockImplementationOnce(() => new Promise((resolve) => (resolveStale = resolve)))
      .mockImplementationOnce(() => Promise.resolve(current));
    const { connection } = setup([], { createClient: () => ({ joinOrCreate }) });

    connection.start();
    await flush();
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
    const { connection } = setup([], { createClient: () => ({ joinOrCreate }) });

    connection.start();
    await flush();
    await connection.stop();
    connection.start();
    await flush();
    rejectStale(codeError(undefined));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(joinOrCreate).toHaveBeenCalledTimes(2);
    await connection.stop();
  });
});

describe('ZoneConnection movement messages (M2)', () => {
  it('validates intents with the protocol schemas and sends only while joined', async () => {
    const room = new FakeRoom();
    const { connection } = setup([room]);
    expect(connection.send('move_to', { x: 1, z: 2, seq: 1 })).toBe(false);
    connection.start();
    await flush();
    expect(connection.connected).toBe(true);

    expect(connection.send('move_to', { x: 10.5, z: 20, seq: 7 })).toBe(true);
    expect(connection.send('stop', { seq: 8 })).toBe(true);
    expect(room.send.mock.calls).toEqual([
      ['move_to', { x: 10.5, z: 20, seq: 7 }],
      ['stop', { seq: 8 }],
    ]);

    // Invalid payloads never reach the wire.
    expect(connection.send('move_to', { x: Number.NaN, z: 0 })).toBe(false);
    expect(connection.send('move_to', { x: 1, z: 2, seq: -1 })).toBe(false);
    expect(connection.send('move_to', { x: 1, z: 2, extra: true } as never)).toBe(false);
    expect(connection.send('stop', { seq: 2 ** 32 })).toBe(false);
    expect(room.send).toHaveBeenCalledTimes(2);

    await connection.stop();
    expect(connection.send('stop', {})).toBe(false);
    expect(room.send).toHaveBeenCalledTimes(2);
  });

  it('routes path and move_rejected to their callbacks', async () => {
    const room = new FakeRoom();
    const onPath = vi.fn();
    const onMoveRejected = vi.fn();
    const { connection } = setup([room], { onPath, onMoveRejected });
    connection.start();
    await flush();

    const path = { seq: 3, tick: 120, speed: 5, points: [60, 140, 64, 140] };
    room.emit('path', path);
    expect(onPath).toHaveBeenCalledWith(path);

    const partial = { seq: 5, tick: 121, speed: 5, points: [60, 140, 20, 140], partial: true };
    room.emit('path', partial);
    expect(onPath).toHaveBeenLastCalledWith(partial);
    const whole = { ...partial, seq: 6, partial: false };
    room.emit('path', whole);
    expect(onPath).toHaveBeenLastCalledWith(whole);

    room.emit('move_rejected', { seq: 4, reason: 'blocked', i18nKey: 'error.move_blocked' });
    expect(onMoveRejected).toHaveBeenCalledWith({
      seq: 4,
      reason: 'blocked',
      i18nKey: 'error.move_blocked',
    });
  });

  it('drops malformed path messages and maps unknown rejection reasons to invalid', async () => {
    const room = new FakeRoom();
    const onPath = vi.fn();
    const onMoveRejected = vi.fn();
    const { connection } = setup([room], { onPath, onMoveRejected });
    connection.start();
    await flush();

    room.emit('path', { seq: 1, tick: 1, speed: 5, points: [1, 2, 3] });
    room.emit('path', { seq: 1, tick: 1, speed: 0, points: [1, 2, 3, 4] });
    room.emit('path', { seq: 1, tick: 1, speed: 5, points: [1, Number.NaN] });
    room.emit('path', null);
    room.emit('path', { seq: 1, tick: 1, speed: 5, points: [1, 2, 3, 4], partial: 'yes' });
    room.emit('path', { seq: 1, tick: 1, speed: 5, points: [1, 2, 3, 4], partial: 1 });
    room.emit('path', { seq: 1, tick: 1, speed: 5, points: [1, 2, 3, 4], partial: null });
    expect(onPath).not.toHaveBeenCalled();

    room.emit('move_rejected', { seq: 2, reason: 'teleported', i18nKey: 'evil.key' });
    room.emit('move_rejected', { seq: 'x', reason: 'blocked' });
    // M4.2 reasons: `detour` is known, `too_far` keeps its own key.
    room.emit('move_rejected', { seq: 3, reason: 'detour', i18nKey: 'evil.key' });
    room.emit('move_rejected', { seq: 4, reason: 'too_far' });
    expect(onMoveRejected.mock.calls).toEqual([
      [{ seq: 2, reason: 'invalid', i18nKey: 'error.invalid_message' }],
      [{ seq: 3, reason: 'detour', i18nKey: 'error.move_detour' }],
      [{ seq: 4, reason: 'too_far', i18nKey: 'error.move_too_far' }],
    ]);
  });

  it('keeps the M4.9 stand-first key only on an immobile refusal', () => {
    expect(
      toMoveRejected({ seq: 5, reason: 'immobile', i18nKey: SIT_STAND_FIRST_I18N_KEY }),
    ).toEqual({ seq: 5, reason: 'immobile', i18nKey: SIT_STAND_FIRST_I18N_KEY });
    // A plain immobile refusal (dead, root) keeps its table key.
    expect(toMoveRejected({ seq: 6, reason: 'immobile', i18nKey: 'error.move_immobile' })).toEqual({
      seq: 6,
      reason: 'immobile',
      i18nKey: 'error.move_immobile',
    });
    // The marker on another reason is ignored: the text still comes from the table.
    expect(
      toMoveRejected({ seq: 7, reason: 'blocked', i18nKey: SIT_STAND_FIRST_I18N_KEY }),
    ).toEqual({
      seq: 7,
      reason: 'blocked',
      i18nKey: 'error.move_blocked',
    });
    expect(toMoveRejected({ seq: 8, reason: '???', i18nKey: SIT_STAND_FIRST_I18N_KEY })).toEqual({
      seq: 8,
      reason: 'invalid',
      i18nKey: 'error.invalid_message',
    });
  });

  it('ignores movement messages of a room it no longer uses', async () => {
    const room = new FakeRoom();
    const onPath = vi.fn();
    const { connection } = setup([room], { onPath });
    connection.start();
    await flush();
    await connection.stop();
    room.emit('path', { seq: 1, tick: 1, speed: 5, points: [0, 0, 1, 1] });
    expect(onPath).not.toHaveBeenCalled();
  });

  it('forwards validated combat messages (M3) and drops malformed or empty ones', async () => {
    const room = new FakeRoom();
    const handlers = {
      onCombatEvents: vi.fn(),
      onVitals: vi.fn(),
      onAutoAttack: vi.fn(),
      onCombatRejected: vi.fn(),
      onDied: vi.fn(),
    };
    const { connection } = setup([room], handlers);
    connection.start();
    await flush();

    room.emit('combat_events', { tick: 3, events: [] });
    room.emit('combat_events', {
      tick: 4,
      events: [{ src: 1, dst: 2, dmg: 5, crit: false, miss: false, killed: true }],
    });
    room.emit('vitals', { hp: 50, maxHp: 80, mp: 10, maxMp: 30 });
    room.emit('vitals', { hp: 'lots' });
    room.emit('auto_attack', { target: 2 });
    room.emit('combat_rejected', { action: 'attack', reason: 'out_of_range' });
    room.emit('died', { killerId: 2, killerNameKey: 'mob.grey_wolf.name' });

    expect(handlers.onCombatEvents.mock.calls).toEqual([
      [{ tick: 4, events: [{ src: 1, dst: 2, dmg: 5, crit: false, miss: false, killed: true }] }],
    ]);
    expect(handlers.onVitals.mock.calls).toEqual([[{ hp: 50, maxHp: 80, mp: 10, maxMp: 30 }]]);
    expect(handlers.onAutoAttack).toHaveBeenCalledWith({ target: 2 });
    expect(handlers.onCombatRejected).toHaveBeenCalledWith({
      action: 'attack',
      reason: 'out_of_range',
      i18nKey: 'error.target_out_of_range',
    });
    expect(handlers.onDied).toHaveBeenCalledWith({
      killerId: 2,
      killerNameKey: 'mob.grey_wolf.name',
    });
  });

  it('forwards validated progression messages (M4) and drops malformed ones', async () => {
    const room = new FakeRoom();
    const handlers = {
      onProgress: vi.fn(),
      onStats: vi.fn(),
      onXpGain: vi.fn(),
      onLevelUp: vi.fn(),
    };
    const { connection } = setup([room], handlers);
    connection.start();
    await flush();

    room.emit('progress', { level: 2, xp: 10, xpToNext: 528, sp: 4 });
    room.emit('progress', { level: 'two' });
    room.emit('stats', { level: 2 });
    room.emit('xp_gain', { xp: 40, sp: 3, source: 9 });
    room.emit('xp_gain', { xp: -5, sp: 0, source: 9 });
    room.emit('level_up', { level: 2 });
    room.emit('level_up', {});

    expect(handlers.onProgress.mock.calls).toEqual([[{ level: 2, xp: 10, xpToNext: 528, sp: 4 }]]);
    expect(handlers.onStats).not.toHaveBeenCalled();
    expect(handlers.onXpGain.mock.calls).toEqual([[{ xp: 40, sp: 3, source: 9 }]]);
    expect(handlers.onLevelUp.mock.calls).toEqual([[{ level: 2 }]]);
  });

  it('sends the M3 intents after validating them', async () => {
    const room = new FakeRoom();
    const { connection } = setup([room]);
    connection.start();
    await flush();
    expect(connection.send('target', { entityId: 5 })).toBe(true);
    expect(connection.send('target', { entityId: null })).toBe(true);
    expect(connection.send('attack', { entityId: 5, seq: 3 })).toBe(true);
    expect(connection.send('respawn', {})).toBe(true);
    expect(connection.send('attack', { entityId: -1 })).toBe(false);
    expect(room.send.mock.calls).toEqual([
      ['target', { entityId: 5 }],
      ['target', { entityId: null }],
      ['attack', { entityId: 5, seq: 3 }],
      ['respawn', {}],
    ]);
  });
});

describe('ZoneConnection running and ping (M4.5)', () => {
  it('forwards run_state and re-timed paths, drops malformed ones', async () => {
    const room = new FakeRoom();
    const onRunState = vi.fn();
    const onPath = vi.fn();
    const { connection } = setup([room], { onRunState, onPath });
    connection.start();
    await flush();

    room.emit('run_state', { run: true, locked: false, extra: 1 });
    room.emit('run_state', { run: 'yes', locked: false });
    room.emit('run_state', null);
    const retimed = { seq: 4, tick: 9, speed: 5, points: [0, 0, 1, 1], retimed: true };
    room.emit('path', retimed);
    room.emit('path', { ...retimed, retimed: 'yes' });

    expect(onRunState.mock.calls).toEqual([[{ run: true, locked: false }]]);
    expect(onPath.mock.calls).toEqual([[retimed]]);
  });

  it('sends set_run and move_to with run after validating them', async () => {
    const room = new FakeRoom();
    const { connection } = setup([room]);
    connection.start();
    await flush();
    expect(connection.send('set_run', { run: true })).toBe(true);
    expect(connection.send('move_to', { x: 3, z: 4, seq: 2, run: false })).toBe(true);
    expect(connection.send('set_run', { run: 1 } as never)).toBe(false);
    expect(room.send.mock.calls).toEqual([
      ['set_run', { run: true }],
      ['move_to', { x: 3, z: 4, seq: 2, run: false }],
    ]);
  });

  it('M4.8: forwards sit_state and sit_rejected, drops malformed ones', async () => {
    const room = new FakeRoom();
    const onSitState = vi.fn();
    const onSitRejected = vi.fn();
    const { connection } = setup([room], { onSitState, onSitRejected });
    connection.start();
    await flush();

    room.emit('sit_state', { sitting: false, regenFactor: 3 });
    room.emit('sit_state', { sitting: true, regenFactor: 3, reason: 'command', extra: 1 });
    room.emit('sit_state', { sitting: false, regenFactor: 3, reason: 'teleported' });
    room.emit('sit_state', { sitting: 'yes', regenFactor: 3 });
    room.emit('sit_state', { sitting: true });
    room.emit('sit_state', null);
    room.emit('sit_rejected', { reason: 'in_combat', i18nKey: 'evil.key' });
    room.emit('sit_rejected', { reason: 'nonsense' });
    room.emit('sit_rejected', 'x');

    expect(onSitState.mock.calls).toEqual([
      [{ sitting: false, regenFactor: 3 }],
      [{ sitting: true, regenFactor: 3, reason: 'command' }],
      [{ sitting: false, regenFactor: 3 }],
    ]);
    expect(onSitRejected.mock.calls).toEqual([
      [{ reason: 'in_combat', i18nKey: 'error.sit_in_combat' }],
      [{ reason: 'invalid', i18nKey: 'error.invalid_message' }],
    ]);
  });

  it('M4.8: sends sit after validating it', async () => {
    const room = new FakeRoom();
    const { connection } = setup([room]);
    connection.start();
    await flush();
    expect(connection.send('sit', { sit: true })).toBe(true);
    expect(connection.send('sit', { sit: 'yes' } as never)).toBe(false);
    expect(room.send.mock.calls).toEqual([['sit', { sit: true }]]);
  });

  it('M7: forwards the effects after their shape check', async () => {
    const room = new FakeRoom();
    const handlers = { onEffects: vi.fn() };
    const { connection } = setup([room], handlers);
    connection.start();
    await flush();

    room.emit('effects', { entity: 4, list: [] });
    room.emit('effects', 'nope');
    expect(handlers.onEffects.mock.calls).toEqual([[{ entity: 4, list: [] }]]);
  });

  it('M5.1: forwards event_state, event_progress and event_reward after their checks', async () => {
    const room = new FakeRoom();
    const handlers = { onEventState: vi.fn(), onEventProgress: vi.fn(), onEventReward: vi.fn() };
    const { connection } = setup([room], {
      routes: routesOf({
        event_state: on(toEventState, handlers.onEventState),
        event_progress: on(toEventProgress, handlers.onEventProgress),
        event_reward: on(toEventReward, handlers.onEventReward),
      }),
    });
    connection.start();
    await flush();

    const state = {
      id: 'event.gate_drill',
      kind: 'invasion',
      nameKey: 'event.gate_drill.name',
      phase: 'announced',
      wave: 0,
      waves: 1,
      remainingMs: 5000,
    };
    room.emit('event_state', state);
    room.emit('event_state', { ...state, phase: 'nope' });
    room.emit('event_progress', { id: 'event.gate_drill', share: 0.5, eligible: true });
    room.emit('event_progress', { id: 'event.gate_drill', share: 2, eligible: true });
    const reward = {
      id: 'event.gate_drill',
      nameKey: 'event.gate_drill.name',
      xp: 50,
      sp: 5,
      currency: 20,
      items: [],
    };
    room.emit('event_reward', reward);
    room.emit('event_reward', { ...reward, xp: -5 });

    expect(handlers.onEventState.mock.calls).toEqual([[state]]);
    expect(handlers.onEventProgress.mock.calls).toEqual([
      [{ id: 'event.gate_drill', share: 0.5, eligible: true }],
    ]);
    expect(handlers.onEventReward.mock.calls).toEqual([[reward]]);
  });

  it('M4.20: messages of a feature: heard after the listeners of the app, and only of the current room', async () => {
    const [room, next] = [new FakeRoom(), new FakeRoom()];
    const seen: string[] = [];
    const { connection } = setup([room, next], {
      onRoom: (joined) => {
        if (joined) seen.push((joined as FakeRoom).messages.has('travel_state') ? 'late' : 'room');
      },
      routes: routesOf({
        discoveries: on(toDiscoveries, (m) => seen.push(`d:${m.waystones.join(',')}`)),
        discovery_found: on(toDiscoveryFound, (m) => seen.push(`f:${m.id}`)),
        travel_state: on(toTravelState, (m) => seen.push(`s:${m.to ?? '-'}`)),
        travel_rejected: on(toTravelRejected, (m) => seen.push(`r:${m.reason}`)),
      }),
    });
    connection.start();
    await flush();
    room.emit('discoveries', { waystones: ['lipovec'], landmarks: [] });
    room.emit('discovery_found', { kind: 'waystone', id: 'navrsi', xp: 0 });
    room.emit('discovery_found', { kind: 'bogus' });
    room.emit('travel_state', { to: null, castMs: 0, remainingMs: 0, cooldownMs: 0 });
    room.emit('travel_rejected', { reason: 'busy' });
    const all = ['room', 'd:lipovec', 'f:navrsi', 's:-', 'r:busy'];
    expect(seen).toEqual(all);
    room.leaveHandler(1006);
    room.emit('travel_rejected', { reason: 'busy' });
    expect(seen).toEqual(all);
    await vi.advanceTimersByTimeAsync(2_000);
    room.emit('travel_rejected', { reason: 'busy' });
    next.emit('travel_rejected', { reason: 'busy' });
    expect(seen).toEqual([...all, 'room', 'r:busy']);
  });

  it('M7: sends skill_use and hotbar_set after validating them', async () => {
    const room = new FakeRoom();
    const { connection } = setup([room]);
    connection.start();
    await flush();
    expect(connection.send('skill_use', { skillId: 'skill.spark_rune', targetId: 7 })).toBe(true);
    expect(connection.send('skill_use', { skillId: 'Spark' })).toBe(false);
    expect(connection.send('hotbar_set', { slot: 2, entry: null })).toBe(true);
    expect(
      connection.send('hotbar_set', { slot: 2, entry: { type: 'action', id: 'dance' } } as never),
    ).toBe(false);
    expect(room.send.mock.calls).toEqual([
      ['skill_use', { skillId: 'skill.spark_rune', targetId: 7 }],
      ['hotbar_set', { slot: 2, entry: null }],
    ]);
  });

  it('pings through the room when it can, only for the current room', async () => {
    const room = new FakeRoom();
    let answer: ((ms: number) => void) | null = null;
    const pingRoom = Object.assign(room, {
      ping: (callback: (ms: number) => void) => {
        answer = callback;
      },
    });
    const { connection } = setup([pingRoom]);
    expect(connection.ping(() => {})).toBe(false);
    connection.start();
    await flush();
    const samples: number[] = [];
    expect(connection.ping((ms) => samples.push(ms))).toBe(true);
    (answer as ((ms: number) => void) | null)?.(42);
    expect(samples).toEqual([42]);
    connection.ping((ms) => samples.push(ms));
    await connection.stop();
    (answer as ((ms: number) => void) | null)?.(50);
    expect(samples).toEqual([42]);
  });

  it('two who ask at once share one ping: the SDK keeps one start and one answer (R2.1)', async () => {
    // As `Room.ping` of @colyseus/sdk 0.18 does it.
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    let started = 0;
    let waits: ((ms: number) => void) | undefined;
    const pong = () => {
      waits?.(now - started);
      waits = undefined;
    };
    const room = Object.assign(new FakeRoom(), {
      ping: (callback: (ms: number) => void) => {
        started = now;
        waits = callback;
      },
    });
    const { connection } = setup([room]);
    connection.start();
    await flush();
    const samples: [string, number][] = [];
    const ask = (who: string) => connection.ping((ms) => samples.push([who, ms]));
    ask('monitor');
    now += 150;
    ask('marks');
    now += 50;
    pong();
    expect(samples).toEqual([
      ['monitor', 200],
      ['marks', 200],
    ]);
    // An answer that got lost with the socket does not end the measuring.
    ask('marks');
    now += 6000;
    ask('marks');
    now += 80;
    pong();
    expect(samples.slice(2)).toEqual([['marks', 80]]);
    vi.restoreAllMocks();
  });

  it('cannot ping with a room that has no ping (test fakes, old SDK)', async () => {
    const room = new FakeRoom();
    const { connection } = setup([room]);
    connection.start();
    await flush();
    expect(connection.ping(() => {})).toBe(false);
  });
});

describe('ZoneConnection steering (M4.6)', () => {
  it('sends steer and forwards valid steer_ack messages only', async () => {
    const room = new FakeRoom();
    const onSteerAck = vi.fn();
    const { connection } = setup([room], { onSteerAck });
    connection.start();
    await flush();
    expect(connection.send('steer', { angle: 16384, seq: 3, run: true })).toBe(true);
    expect(connection.send('steer', { angle: null, seq: 4 })).toBe(true);
    expect(connection.send('steer', { angle: 70_000, seq: 5 })).toBe(false);
    expect(room.send.mock.calls).toEqual([
      ['steer', { angle: 16384, seq: 3, run: true }],
      ['steer', { angle: null, seq: 4 }],
    ]);
    const ack = { seq: 3, steps: 1, tick: 7, x: 49.5, z: 40, active: true };
    room.emit('steer_ack', ack);
    room.emit('steer_ack', { ...ack, x: 'far' });
    expect(onSteerAck.mock.calls).toEqual([[ack]]);
  });

  it('simulated lag delays sends and messages by half the round trip, not errors', async () => {
    const room = new FakeRoom();
    const onSteerAck = vi.fn();
    const ends: ConnectionEnd[] = [];
    const { connection } = setup([room], {
      onSteerAck,
      simulatedLagMs: 200,
      onEnd: (end) => ends.push(end),
    });
    connection.start();
    await flush();
    connection.send('steer', { angle: 0, seq: 1 });
    room.emit('steer_ack', { seq: 1, steps: 1, tick: 1, x: 1, z: 1, active: true });
    expect(room.send).not.toHaveBeenCalled();
    expect(onSteerAck).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(100);
    expect(room.send.mock.calls).toEqual([['steer', { angle: 0, seq: 1 }]]);
    expect(onSteerAck).toHaveBeenCalledTimes(1);
    // The reason of a close is never delayed behind the (undelayed) leave.
    room.emit('error', ERROR_CODES.kicked_duplicate_login);
    expect(ends.map((end) => end.reason)).toEqual(['kicked_duplicate']);
  });

  it('drops lagged calls of a room that is gone', async () => {
    const room = new FakeRoom();
    const onSteerAck = vi.fn();
    const { connection } = setup([room], { onSteerAck, simulatedLagMs: 200 });
    connection.start();
    await flush();
    connection.send('stop', { seq: 1 });
    room.emit('steer_ack', { seq: 1, steps: 1, tick: 1, x: 1, z: 1, active: true });
    await connection.stop();
    await vi.advanceTimersByTimeAsync(500);
    expect(room.send).not.toHaveBeenCalled();
    expect(onSteerAck).not.toHaveBeenCalled();
  });
});

describe('ZoneConnection maintenance (P1.2)', () => {
  const MAINTENANCE = ERROR_CODES.maintenance;
  /** `random: () => 1` → 1.2 × MAINTENANCE_RETRY_MS. */
  const DELAY = Math.round(MAINTENANCE_RETRY_MS * 1.2);

  it('a join refused with 4010 enters maintenance mode and retries with resume', async () => {
    const room = new FakeRoom();
    const { connection, statuses, ends, joinOrCreate } = setup([codeError(MAINTENANCE.code), room]);
    connection.start();
    await flush();
    expect(statuses).toEqual([{ kind: 'connecting' }, { kind: 'maintenance', retryInMs: DELAY }]);
    expect(ends).toEqual([]);

    await vi.advanceTimersByTimeAsync(DELAY - 1);
    expect(joinOrCreate).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(joinOrCreate).toHaveBeenCalledTimes(2);
    expect(joinOrCreate.mock.calls[1]?.[1]).toMatchObject({ resume: true });
    expect(statuses.slice(2)).toEqual([
      { kind: 'maintenance', retryInMs: null },
      { kind: 'connected', serverVersion: null },
    ]);
    expect(connection.connected).toBe(true);
  });

  it('jitters the maintenance retry between 0.8 and 1.2 times the base delay', () => {
    expect(maintenanceRetryDelayMs(() => 0)).toBe(MAINTENANCE_RETRY_MS * 0.8);
    expect(maintenanceRetryDelayMs(() => 0.5)).toBe(MAINTENANCE_RETRY_MS);
    expect(maintenanceRetryDelayMs(() => 1)).toBe(DELAY);
  });

  it('error 4010 followed by the close enters maintenance mode (no onEnd)', async () => {
    const first = new FakeRoom();
    const second = new FakeRoom();
    const { connection, statuses, ends, joinOrCreate } = setup([first, second]);
    connection.start();
    await flush();
    first.emit('error', MAINTENANCE);
    expect(connection.connected).toBe(true);
    first.leaveHandler(4000);
    expect(connection.connected).toBe(false);
    expect(statuses.at(-1)).toEqual({ kind: 'maintenance', retryInMs: DELAY });
    expect(ends).toEqual([]);

    await vi.advanceTimersByTimeAsync(DELAY);
    expect(joinOrCreate).toHaveBeenCalledTimes(2);
    expect(joinOrCreate.mock.calls[1]?.[1]).toMatchObject({ resume: true });
    expect(statuses.at(-1)).toEqual({ kind: 'connected', serverVersion: null });
  });

  it('a drop right after error 4010 ends the SDK reconnection and enters maintenance', async () => {
    const room = new FakeRoom();
    const { connection, statuses, rooms } = setup([room]);
    connection.start();
    await flush();
    room.emit('error', MAINTENANCE);
    room.dropHandler(4010);
    expect(statuses.map((status) => status.kind)).not.toContain('reconnecting');
    expect(statuses.at(-1)).toEqual({ kind: 'maintenance', retryInMs: DELAY });
    expect(room.leave).toHaveBeenCalledWith(true);
    expect(rooms.at(-1)).toBeNull();
    // The SDK reports the leave of that room afterwards: ignored (not the current room).
    room.leaveHandler(4000);
    expect(statuses.filter((status) => status.kind === 'maintenance')).toHaveLength(1);
    expect(connection.active).toBe(true);
  });

  it('a plain drop (no 4010) still lets the SDK reconnect', async () => {
    const room = new FakeRoom();
    const { connection, statuses } = setup([room]);
    connection.start();
    await flush();
    room.dropHandler(1006);
    expect(statuses.at(-1)).toEqual({ kind: 'reconnecting' });
    expect(room.leave).not.toHaveBeenCalled();
  });

  it('network failures while the server restarts keep maintenance mode', async () => {
    const room = new FakeRoom();
    const { connection, statuses } = setup([
      codeError(MAINTENANCE.code),
      new Error('connect ECONNREFUSED'),
      codeError(ERROR_CODES.server_error.code),
      room,
    ]);
    connection.start();
    await flush();
    await vi.advanceTimersByTimeAsync(DELAY);
    expect(statuses.at(-1)).toEqual({ kind: 'maintenance', retryInMs: DELAY });
    await vi.advanceTimersByTimeAsync(DELAY);
    expect(statuses.at(-1)).toEqual({ kind: 'maintenance', retryInMs: DELAY });
    await vi.advanceTimersByTimeAsync(DELAY);
    expect(statuses.at(-1)).toEqual({ kind: 'connected', serverVersion: null });
    expect(statuses.map((status) => status.kind)).not.toContain('disconnected');
  });

  it('leaves maintenance mode after a successful join (later drops use the normal backoff)', async () => {
    const room = new FakeRoom();
    const { connection, statuses } = setup([codeError(MAINTENANCE.code), room]);
    connection.start();
    await flush();
    await vi.advanceTimersByTimeAsync(DELAY);
    room.emit('error', ERROR_CODES.server_error);
    room.leaveHandler(4002);
    expect(statuses.at(-1)).toEqual({
      kind: 'disconnected',
      errorKey: ERROR_CODES.server_error.i18nKey,
      retryInMs: retryDelayMs(0, () => 1),
    });
  });

  it('a new deploy (4001) during maintenance still ends as outdated', async () => {
    const { connection, statuses, ends } = setup([
      codeError(MAINTENANCE.code),
      codeError(ERROR_CODES.outdated_client.code),
    ]);
    connection.start();
    await flush();
    await vi.advanceTimersByTimeAsync(DELAY);
    expect(ends.map((end) => end.reason)).toEqual(['outdated']);
    expect(statuses.at(-1)).toEqual({
      kind: 'disconnected',
      errorKey: ERROR_CODES.outdated_client.i18nKey,
      retryInMs: null,
    });
    await vi.advanceTimersByTimeAsync(DELAY * 3);
    expect(connection.active).toBe(false);
  });

  it('banned (4008) during maintenance ends as banned', async () => {
    const { connection, ends } = setup([
      codeError(MAINTENANCE.code),
      codeError(ERROR_CODES.banned.code),
    ]);
    connection.start();
    await flush();
    await vi.advanceTimersByTimeAsync(DELAY);
    expect(ends.map((end) => end.reason)).toEqual(['banned']);
  });

  it('retryNow joins at once while a retry is pending, otherwise does nothing', async () => {
    const room = new FakeRoom();
    const { connection, joinOrCreate, statuses } = setup([codeError(MAINTENANCE.code), room]);
    connection.retryNow();
    expect(joinOrCreate).not.toHaveBeenCalled();
    connection.start();
    await flush();
    expect(joinOrCreate).toHaveBeenCalledTimes(1);
    connection.retryNow();
    await flush();
    expect(joinOrCreate).toHaveBeenCalledTimes(2);
    expect(joinOrCreate.mock.calls[1]?.[1]).toMatchObject({ resume: true });
    expect(statuses.at(-1)).toEqual({ kind: 'connected', serverVersion: null });
    // Joined: nothing pending, and the cancelled timer never fires a third join.
    connection.retryNow();
    await vi.advanceTimersByTimeAsync(DELAY * 2);
    expect(joinOrCreate).toHaveBeenCalledTimes(2);
  });

  it('retryNow also skips the wait of a transient disconnect', async () => {
    const room = new FakeRoom();
    const { connection, joinOrCreate } = setup([new Error('offline'), room]);
    connection.start();
    await flush();
    connection.retryNow();
    await flush();
    expect(joinOrCreate).toHaveBeenCalledTimes(2);
    expect(connection.connected).toBe(true);
  });

  it('stop() during maintenance cancels the retry', async () => {
    const { connection, joinOrCreate } = setup([codeError(MAINTENANCE.code)]);
    connection.start();
    await flush();
    await connection.stop();
    await vi.advanceTimersByTimeAsync(DELAY * 2);
    expect(joinOrCreate).toHaveBeenCalledTimes(1);
    connection.retryNow();
    expect(joinOrCreate).toHaveBeenCalledTimes(1);
  });

  it('forwards valid server_notice messages of the current room and drops invalid ones', async () => {
    const room = new FakeRoom();
    const onServerNotice = vi.fn();
    const { connection } = setup([room], { onServerNotice });
    connection.start();
    await flush();
    const scheduled = {
      kind: 'scheduled',
      i18nKey: SERVER_NOTICE_KEYS.scheduledMinutes,
      params: { minutes: 10 },
      shutdownAt: 1_000_000,
      remainingMs: 600_000,
      reason: 'update',
    };
    room.emit('server_notice', scheduled);
    room.emit('server_notice', { kind: 'cancelled', i18nKey: SERVER_NOTICE_KEYS.cancelled });
    room.emit('server_notice', { ...scheduled, kind: 'shutdown' });
    room.emit('server_notice', { ...scheduled, remainingMs: -1 });
    room.emit('server_notice', { ...scheduled, reason: 'whim' });
    room.emit('server_notice', { ...scheduled, extra: true });
    room.emit('server_notice', null);
    expect(onServerNotice.mock.calls).toEqual([
      [scheduled],
      [{ kind: 'cancelled', i18nKey: SERVER_NOTICE_KEYS.cancelled }],
    ]);
    await connection.stop();
    room.emit('server_notice', scheduled);
    expect(onServerNotice).toHaveBeenCalledTimes(2);
  });
});

describe('a phone that is looked at again', () => {
  /** A room of the SDK as far as the way back needs it; `answers` = the socket lives. */
  class PhoneRoom extends FakeRoom {
    answers = true;
    readonly reconnection = { maxDelay: 5_000 };
    readonly connection = { close: vi.fn((code?: number) => this.dropHandler(code ?? 0)) };
    ping(callback: (ms: number) => void): void {
      if (this.answers) callback(40);
    }
  }
  const DUPLICATE = ERROR_CODES.kicked_duplicate_login;
  /** Locked for so long; the timers of a page stand still meanwhile. */
  const away = (connection: ZoneConnection, ms: number) => {
    connection.pageSeen(false);
    vi.setSystemTime(Date.now() + ms);
    connection.pageSeen(true);
  };
  const RESUME: unknown = expect.objectContaining({ resume: true });
  async function inWorld(
    then: Array<FakeRoom | Error> = [],
    overrides: Partial<ConnectionOptions> = {},
  ) {
    const room = new PhoneRoom();
    const all = setup([room, ...then], { handheld: true, ...overrides });
    all.connection.start();
    await flush();
    return { room, ...all };
  }

  it('leaves a socket that answers alone, and looks for a lost seat every second', async () => {
    const { room, connection, joinOrCreate, statuses } = await inWorld();
    expect(room.reconnection.maxDelay).toBe(HANDHELD_RETRY_MS);
    const before = statuses.length;
    away(connection, SEAT_KEPT_MS * 3);
    await vi.advanceTimersByTimeAsync(SILENT_SOCKET_MS * 2);
    expect(room.connection.close).not.toHaveBeenCalled();
    expect(joinOrCreate).toHaveBeenCalledTimes(1);
    expect(statuses).toHaveLength(before);
  });

  it('within 20 s: takes a silent socket for lost, says so and keeps the seat', async () => {
    const { room, connection, joinOrCreate, statuses } = await inWorld();
    room.answers = false;
    away(connection, 10_000);
    await vi.advanceTimersByTimeAsync(SILENT_SOCKET_MS);
    expect(room.connection.close).toHaveBeenCalledTimes(1);
    expect(statuses.at(-1)).toEqual({ kind: 'reconnecting' });
    // The SDK has its seat back: nobody joined, nobody left.
    room.reconnectHandler();
    expect(statuses.at(-1)).toMatchObject({ kind: 'connected' });
    expect(joinOrCreate).toHaveBeenCalledTimes(1);
    expect(room.leave).not.toHaveBeenCalled();
  });

  it('within 20 s: does not disturb the SDK that is looking for the seat already', async () => {
    const { room, connection, joinOrCreate } = await inWorld();
    room.dropHandler(1006);
    away(connection, SEAT_KEPT_MS - 1);
    await vi.advanceTimersByTimeAsync(SILENT_SOCKET_MS * 2);
    expect(room.leave).not.toHaveBeenCalled();
    expect(joinOrCreate).toHaveBeenCalledTimes(1);
  });

  it('after 20 s: joins anew at once with `resume`, whether the drop was noticed or not', async () => {
    for (const noticed of [true, false]) {
      const next = new PhoneRoom();
      const { room, connection, joinOrCreate, rooms } = await inWorld([next]);
      room.answers = false;
      if (noticed) room.dropHandler(1006);
      away(connection, SEAT_KEPT_MS);
      await vi.advanceTimersByTimeAsync(noticed ? 0 : SILENT_SOCKET_MS);
      expect(joinOrCreate).toHaveBeenCalledTimes(2);
      expect(joinOrCreate).toHaveBeenLastCalledWith(ZONE_ROOM_NAME, RESUME);
      expect(room.leave).toHaveBeenCalledWith(true);
      expect(rooms).toEqual([room, null, next]);
      // The end of the old room says nothing about the new one.
      room.leaveHandler(4000);
      expect(connection.connected).toBe(true);
      await connection.stop();
    }
  });

  it('4006: waits until the server has noticed the end of its own old socket', async () => {
    const next = new PhoneRoom();
    const { room, connection, ends, joinOrCreate } = await inWorld([
      codeError(DUPLICATE.code),
      codeError(DUPLICATE.code),
      next,
    ]);
    room.dropHandler(1006);
    away(connection, SEAT_KEPT_MS);
    await vi.advanceTimersByTimeAsync(OWN_GHOST_MS);
    expect(joinOrCreate).toHaveBeenCalledTimes(4);
    expect(ends).toEqual([]);
    expect(connection.connected).toBe(true);
  });

  it('4006: ends when somebody else really plays, and never takes the character from him', async () => {
    const { room, connection, ends, joinOrCreate } = await inWorld(
      Array.from({ length: 12 }, () => codeError(DUPLICATE.code)),
    );
    room.dropHandler(1006);
    away(connection, SEAT_KEPT_MS);
    await vi.advanceTimersByTimeAsync(OWN_GHOST_MS * 3);
    expect(ends).toEqual([{ reason: 'kicked_duplicate', errorKey: DUPLICATE.i18nKey }]);
    for (const [, options] of joinOrCreate.mock.calls.slice(1)) expect(options).toEqual(RESUME);
    expect(connection.active).toBe(false);
  });

  it('4006 in the running game ends at once, also right after the return', async () => {
    const { room, connection, ends } = await inWorld();
    away(connection, 5_000);
    room.emit('error', { code: DUPLICATE.code, i18nKey: DUPLICATE.i18nKey });
    expect(ends.map(({ reason }) => reason)).toEqual(['kicked_duplicate']);
  });

  it('skips the wait of its own retry, and asks nothing after the end', async () => {
    const next = new PhoneRoom();
    const { connection, joinOrCreate } = setup([new Error('offline'), next], { handheld: true });
    connection.start();
    await flush();
    away(connection, 1_000);
    await flush();
    expect(joinOrCreate).toHaveBeenCalledTimes(2);
    next.answers = false;
    away(connection, 1_000);
    await connection.stop();
    await vi.advanceTimersByTimeAsync(SILENT_SOCKET_MS * 2);
    expect(next.connection.close).not.toHaveBeenCalled();
    expect(joinOrCreate).toHaveBeenCalledTimes(2);
  });

  it('a tablet and a computer keep the pace of the SDK and only skip the own wait', async () => {
    const { room, connection, joinOrCreate } = await inWorld([], { handheld: false });
    room.answers = false;
    away(connection, SEAT_KEPT_MS * 2);
    await vi.advanceTimersByTimeAsync(SILENT_SOCKET_MS * 2);
    expect(room.reconnection.maxDelay).toBe(5_000);
    expect(room.connection.close).not.toHaveBeenCalled();
    expect(joinOrCreate).toHaveBeenCalledTimes(1);
  });
});

describe('retryDelayMs', () => {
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

describe('ZoneConnection inventory (M5)', () => {
  it('sends the M5 intents and forwards valid inventory and loot messages only', async () => {
    const room = new FakeRoom();
    const onInventory = vi.fn();
    const onInventoryDelta = vi.fn();
    const onInventoryRejected = vi.fn();
    const onLootRejected = vi.fn();
    const { connection } = setup([room], {
      onInventory,
      onInventoryDelta,
      onInventoryRejected,
      onLootRejected,
    });
    connection.start();
    await flush();
    expect(connection.send('loot_pickup', { lootId: 12, seq: 4 })).toBe(true);
    expect(connection.send('loot_pickup_nearest', {})).toBe(true);
    expect(connection.send('item_move', { from: 'bag:0', to: 'bag:01' })).toBe(false);
    expect(room.send.mock.calls).toEqual([
      ['loot_pickup', { lootId: 12, seq: 4 }],
      ['loot_pickup_nearest', {}],
    ]);

    const full = { revision: 3, bagSlots: 40, currency: 12, items: [] };
    room.emit('inventory', full);
    room.emit('inventory', { ...full, bagSlots: 0 });
    expect(onInventory.mock.calls).toEqual([[full]]);

    const delta = { revision: 4, reason: 'loot', upserted: [], removed: [], currency: 20 };
    room.emit('inventory_delta', delta);
    room.emit('inventory_delta', { ...delta, reason: 'stolen' });
    expect(onInventoryDelta.mock.calls).toEqual([[delta]]);

    room.emit('inventory_rejected', { action: 'equip', reason: 'wrong_class', i18nKey: 'x' });
    expect(onInventoryRejected.mock.calls).toEqual([
      [{ action: 'equip', reason: 'wrong_class', i18nKey: 'error.inventory.wrong_class' }],
    ]);
    room.emit('loot_rejected', { lootId: null, reason: 'nothing_nearby', i18nKey: 'x' });
    expect(onLootRejected.mock.calls).toEqual([
      [{ lootId: null, reason: 'nothing_nearby', i18nKey: 'error.loot.nothing_nearby' }],
    ]);
  });
});

describe('ZoneConnection stand-first refusals (M4.9)', () => {
  // app.ts shows `ui.rest.stand_first` for exactly the refusals whose parsed key equals
  // SIT_STAND_FIRST_KEY; this pins the wire → callback half of that path for all three messages.
  it('delivers the server marker key to the move, combat and loot callbacks', async () => {
    const room = new FakeRoom();
    const onMoveRejected = vi.fn();
    const onCombatRejected = vi.fn();
    const onLootRejected = vi.fn();
    const { connection } = setup([room], { onMoveRejected, onCombatRejected, onLootRejected });
    connection.start();
    await flush();

    // Shapes as the server sends them (movement-messages.ts, combat-messages.ts,
    // zone-inventory.ts): the reason stays, only the key marks the seated refusal.
    room.emit('move_rejected', { seq: 1, reason: 'immobile', i18nKey: SIT_STAND_FIRST_I18N_KEY });
    room.emit('combat_rejected', {
      action: 'attack',
      reason: 'out_of_range',
      i18nKey: SIT_STAND_FIRST_I18N_KEY,
    });
    room.emit('loot_rejected', {
      lootId: 9,
      reason: 'out_of_range',
      i18nKey: SIT_STAND_FIRST_I18N_KEY,
    });

    const keys = [onMoveRejected, onCombatRejected, onLootRejected].map(
      (fn) => (fn.mock.calls[0]?.[0] as { i18nKey: string } | undefined)?.i18nKey,
    );
    expect(keys).toEqual([SIT_STAND_FIRST_KEY, SIT_STAND_FIRST_KEY, SIT_STAND_FIRST_KEY]);
    // …which app.ts turns into the hint with the bound sit key.
    expect(standFirstNotice('V')).toEqual({ key: 'ui.rest.stand_first', params: { key: 'V' } });
  });
});
