import {
  COLYSEUS_PATH_PREFIX,
  ERROR_CODES,
  PROTOCOL_VERSION,
  ZONE_ROOM_NAME,
  type WelcomeMessage,
} from '@ronnage/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ZoneConnection,
  colyseusEndpoint,
  retryDelayMs,
  type ClientLike,
  type ConnectionEnd,
  type ConnectionOptions,
  type ConnectionStatus,
  type JoinCredentials,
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
