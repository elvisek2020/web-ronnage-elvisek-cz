import { randomUUID } from 'node:crypto';
import {
  CLIENT_MESSAGE_RATE_LIMITS,
  ERROR_CODES,
  PROTOCOL_VERSION,
  ZONE_ROOM_NAME,
  type SelfMessage,
  type WelcomeMessage,
} from '@ronnage/protocol';
import { matchMaker } from '@colyseus/core';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MOVEMENT_COMMANDS } from '@ronnage/sim';
import type { ZoneRoom } from '../src/rooms/ZoneRoom';
import { TEST_BALANCE, TEST_ZONE, testDeps } from './fixtures';
import {
  counterValue,
  eventually,
  joinAs,
  leftWith,
  near,
  playerNear,
  playersOf,
  type RoomHarness,
  startRoomServer,
  stateOf,
} from './support-room';

let dbUp = true;
let harness: RoomHarness;
let baseUrl = '';

beforeAll(async () => {
  harness = await startRoomServer(({ tokens, characters }) =>
    testDeps({ tokens, characters, pingDb: () => Promise.resolve(dbUp) }),
  );
  baseUrl = `http://127.0.0.1:${(harness.colyseus.server as unknown as { port: number }).port}`;
});
beforeEach(() => {
  harness.characters.saveMode = 'ok';
  harness.characters.failFindOwned = false;
});
afterEach(async () => {
  dbUp = true;
  await harness.colyseus.cleanup();
});
afterAll(async () => {
  await harness.colyseus.shutdown();
});

const serverRoom = (roomId: string) => harness.colyseus.getRoomById<ZoneRoom>(roomId);

describe('ZoneRoom join', () => {
  it('welcomes the client, spawns its character at the saved position and sends self', async () => {
    const character = harness.characters.add({ x: 12.5, z: 33.25, heading: 1.5 });
    const { room, log } = await joinAs(harness, character);

    const welcome = await log.next<WelcomeMessage>('welcome');
    expect(welcome).toEqual({
      protocolVersion: PROTOCOL_VERSION,
      serverVersion: harness.deps.serverVersion,
      tickRateHz: harness.deps.tickRateHz,
      zone: {
        id: TEST_ZONE.id,
        nameKey: TEST_ZONE.name_key,
        width: TEST_ZONE.size.width,
        depth: TEST_ZONE.size.depth,
        spawnX: TEST_ZONE.spawn_point.x,
        spawnZ: TEST_ZONE.spawn_point.z,
      },
      playerSpeedMps: TEST_BALANCE.movement.player_speed_mps,
      runFactor: TEST_BALANCE.movement.run_factor,
    });

    const self = await log.next<SelfMessage>('self');
    await eventually(() =>
      expect(playersOf(room)).toEqual([
        playerNear({
          id: self.entityId,
          name: character.name,
          classId: character.classId,
          x: 12.5,
          z: 33.25,
          heading: 1.5,
        }),
      ]),
    );
    expect(stateOf(room)).toMatchObject({ zoneId: TEST_ZONE.id, playerCount: 1 });
    expect(stateOf(room).players.get(String(self.entityId))?.name).toBe(character.name);
    expect(serverRoom(room.roomId).clients.length).toBe(1);
    await room.leave();
  });

  it.each([
    ['outside the zone', { zoneId: TEST_ZONE.id, x: 500, z: 20 }],
    ['in another zone', { zoneId: 'zone.elsewhere', x: 10, z: 20 }],
  ])('spawns a character saved %s at the zone spawn point', async (_label, saved) => {
    const character = harness.characters.add({ ...saved, heading: 2 });
    const { room, log } = await joinAs(harness, character);
    await log.next('self');
    await eventually(() =>
      expect(playersOf(room)).toMatchObject([
        { x: near(TEST_ZONE.spawn_point.x), z: near(TEST_ZONE.spawn_point.z), heading: near(0) },
      ]),
    );
    await room.leave();
  });

  it.each([
    ['an outdated protocol version', { protocolVersion: PROTOCOL_VERSION + 1 }],
    ['missing join options', {}],
  ])('rejects %s with 4001 outdated_client', async (_label, options) => {
    await expect(harness.colyseus.sdk.joinOrCreate(ZONE_ROOM_NAME, options)).rejects.toMatchObject({
      code: ERROR_CODES.outdated_client.code,
      message: ERROR_CODES.outdated_client.i18nKey,
    });
  });

  it('rejects malformed join options with 4002 invalid_message', async () => {
    await expect(
      harness.colyseus.sdk.joinOrCreate(ZONE_ROOM_NAME, {
        protocolVersion: PROTOCOL_VERSION,
        accessToken: 'x',
        characterId: 'not-a-uuid',
      }),
    ).rejects.toMatchObject({ code: ERROR_CODES.invalid_message.code });
  });

  it('rejects an unknown access token with 4004 unauthorized', async () => {
    const character = harness.characters.add();
    await expect(joinAs(harness, character, { token: 'garbage' })).rejects.toMatchObject({
      code: ERROR_CODES.unauthorized.code,
      message: ERROR_CODES.unauthorized.i18nKey,
    });
  });

  it('rejects a character of another account with 4005 character_not_found', async () => {
    const mine = harness.characters.add();
    const foreign = harness.characters.add();
    const token = harness.tokens.issue(mine.accountId);
    await expect(joinAs(harness, foreign, { token })).rejects.toMatchObject({
      code: ERROR_CODES.character_not_found.code,
      message: ERROR_CODES.character_not_found.i18nKey,
    });
    await expect(joinAs(harness, { ...mine, id: randomUUID() }, { token })).rejects.toMatchObject({
      code: ERROR_CODES.character_not_found.code,
    });
  });

  it('rejects with 4500 server_error when the repository fails', async () => {
    const character = harness.characters.add();
    harness.characters.failFindOwned = true;
    await expect(joinAs(harness, character)).rejects.toMatchObject({
      code: ERROR_CODES.server_error.code,
      message: ERROR_CODES.server_error.i18nKey,
    });
  });

  it('counts join outcomes in ronnage_zone_joins_total', async () => {
    const { zoneJoins } = harness.deps.metrics;
    const before = await counterValue(zoneJoins, { result: 'unauthorized' });
    await expect(joinAs(harness, harness.characters.add(), { token: 'nope' })).rejects.toThrow();
    expect(await counterValue(zoneJoins, { result: 'unauthorized' })).toBe(before + 1);
    expect(await counterValue(zoneJoins, { result: 'ok' })).toBeGreaterThan(0);
  });

  it('kicks the client with server_error when the spawn fails (unknown class)', async () => {
    const character = harness.characters.add({ classId: 'class.missing' });
    const { room, log } = await joinAs(harness, character);
    const left = leftWith(room);
    await expect(log.next('error')).resolves.toEqual(ERROR_CODES.server_error);
    await left;
    expect(log.all('self')).toEqual([]);
  });
});

describe('ZoneRoom presence', () => {
  it('lets two clients see each other', async () => {
    const a = harness.characters.add({ name: 'Alfa', x: 10, z: 10 });
    const b = harness.characters.add({ name: 'Beta', x: 20, z: 30 });
    const pa = await joinAs(harness, a);
    const pb = await joinAs(harness, b);
    const selfA = await pa.log.next<SelfMessage>('self');
    const selfB = await pb.log.next<SelfMessage>('self');
    expect(selfA.entityId).not.toBe(selfB.entityId);

    const expected = [
      playerNear({
        id: selfA.entityId,
        name: 'Alfa',
        classId: a.classId,
        x: 10,
        z: 10,
        heading: 0.5,
      }),
      playerNear({
        id: selfB.entityId,
        name: 'Beta',
        classId: b.classId,
        x: 20,
        z: 30,
        heading: 0.5,
      }),
    ];
    await eventually(() => {
      expect(playersOf(pa.room)).toEqual(expected);
      expect(playersOf(pb.room)).toEqual(expected);
    });
    expect(stateOf(pa.room).playerCount).toBe(2);
    await Promise.all([pa.room.leave(), pb.room.leave()]);
  });

  it('removes a leaving player for the others and saves its last position', async () => {
    const a = harness.characters.add({ name: 'Alfa', x: 11, z: 22, heading: 0.25, version: 7 });
    const b = harness.characters.add({ name: 'Beta' });
    const pa = await joinAs(harness, a);
    const pb = await joinAs(harness, b);
    await pa.log.next('self');
    await eventually(() => expect(playersOf(pb.room)).toHaveLength(2));

    await pa.room.leave();
    await eventually(() => expect(playersOf(pb.room).map((p) => p.name)).toEqual(['Beta']));
    expect(stateOf(pb.room).playerCount).toBe(1);
    await eventually(() =>
      expect(harness.characters.savesOf(a.id)).toEqual([
        {
          characterId: a.id,
          expectedVersion: 7,
          zoneId: TEST_ZONE.id,
          x: 11,
          z: 22,
          heading: 0.25,
          hp: a.hp,
          mp: a.mp,
          level: a.level,
          xp: a.xp,
          sp: a.sp,
          leftWorld: true,
        },
      ]),
    );
    expect(harness.characters.records.get(a.id)?.version).toBe(8);
    expect(harness.characters.savesOf(b.id)).toEqual([]);
    await pb.room.leave();
  });

  it('replaces the older connection on a duplicate login and keeps the entity', async () => {
    const kicksBefore = await counterValue(harness.deps.metrics.duplicateKicks);
    const a = harness.characters.add({ name: 'Alfa' });
    const b = harness.characters.add({ name: 'Beta' });
    const observer = await joinAs(harness, b);
    const first = await joinAs(harness, a);
    const firstSelf = await first.log.next<SelfMessage>('self');
    await eventually(() => expect(playersOf(observer.room)).toHaveLength(2));
    const firstLeft = leftWith(first.room);

    const second = await joinAs(harness, a);
    await expect(first.log.next('error')).resolves.toEqual(ERROR_CODES.kicked_duplicate_login);
    await firstLeft;
    const secondSelf = await second.log.next<SelfMessage>('self');
    expect(secondSelf.entityId).toBe(firstSelf.entityId);
    expect(await counterValue(harness.deps.metrics.duplicateKicks)).toBe(kicksBefore + 1);

    // The older connection neither despawned nor saved the character.
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(harness.characters.savesOf(a.id)).toEqual([]);
    expect(playersOf(observer.room).map((p) => [p.name, p.id])).toEqual([
      ['Alfa', firstSelf.entityId],
      ['Beta', expect.any(Number)],
    ]);
    expect(serverRoom(second.room.roomId).clients.length).toBe(2);

    // The new connection now owns the character: leaving despawns and saves once.
    await second.room.leave();
    await eventually(() => expect(playersOf(observer.room).map((p) => p.name)).toEqual(['Beta']));
    await eventually(() => expect(harness.characters.savesOf(a.id)).toHaveLength(1));
    expect(harness.characters.savesOf(a.id)[0]).toMatchObject({ expectedVersion: 1 });
    await observer.room.leave();
  });

  it('keeps the room running when a save conflicts', async () => {
    const before = await counterValue(harness.deps.metrics.characterSaves, {
      trigger: 'leave',
      result: 'conflict',
    });
    harness.characters.saveMode = 'conflict';
    const a = harness.characters.add({ name: 'Alfa' });
    const b = harness.characters.add({ name: 'Beta' });
    const pa = await joinAs(harness, a);
    const pb = await joinAs(harness, b);
    await eventually(() => expect(playersOf(pb.room)).toHaveLength(2));
    await pa.room.leave();
    await eventually(() => expect(harness.characters.savesOf(a.id)).toHaveLength(1));
    await eventually(async () =>
      expect(
        await counterValue(harness.deps.metrics.characterSaves, {
          trigger: 'leave',
          result: 'conflict',
        }),
      ).toBe(before + 1),
    );
    // The client's decoded state lags behind the server-side counters: wait for the removal
    // first, then check that the room keeps ticking after the failed save.
    await eventually(() => expect(playersOf(pb.room).map((p) => p.name)).toEqual(['Beta']));
    const tick = stateOf(pb.room).tick;
    await eventually(() => expect(stateOf(pb.room).tick).toBeGreaterThan(tick));
    await pb.room.leave();
  });

  it('saves every character when the room is disposed', async () => {
    const a = harness.characters.add({ name: 'Alfa', x: 1, z: 2 });
    const b = harness.characters.add({ name: 'Beta', x: 3, z: 4 });
    const pa = await joinAs(harness, a);
    const pb = await joinAs(harness, b);
    await pa.log.next('self');
    await pb.log.next('self');

    await serverRoom(pa.room.roomId).disconnect();
    await eventually(() => {
      expect(harness.characters.savesOf(a.id)).toMatchObject([{ x: 1, z: 2, leftWorld: true }]);
      expect(harness.characters.savesOf(b.id)).toMatchObject([{ x: 3, z: 4, leftWorld: true }]);
    });
  });

  it('saves with trigger shutdown when the server shuts down', async () => {
    const saves = () =>
      counterValue(harness.deps.metrics.characterSaves, { trigger: 'shutdown', result: 'ok' });
    const before = await saves();
    const a = harness.characters.add({ name: 'Alfa' });
    const pa = await joinAs(harness, a);
    await pa.log.next('self');
    const left = leftWith(pa.room);

    serverRoom(pa.room.roomId).onBeforeShutdown();
    await left;
    await eventually(() => expect(harness.characters.savesOf(a.id)).toHaveLength(1));
    await eventually(async () => expect(await saves()).toBe(before + 1));
  });
});

describe('ZoneRoom messages', () => {
  it('answers an invalid message with invalid_message and keeps the client connected', async () => {
    const { room, log } = await joinAs(harness, harness.characters.add());
    room.send('move_to', { x: 'north' });
    await expect(log.next('error')).resolves.toEqual(ERROR_CODES.invalid_message);

    room.send('teleport', {});
    await expect(log.next('error', 2)).resolves.toEqual(ERROR_CODES.invalid_message);
    expect(room.connection.isOpen).toBe(true);
    await room.leave();
  });

  it('drops messages over the per-type rate limit with rate_limited', async () => {
    const { room, log } = await joinAs(harness, harness.characters.add());
    for (let i = 0; i <= CLIENT_MESSAGE_RATE_LIMITS.chat; i++) {
      room.send('chat', { channel: 'say', text: `ahoj ${i}` });
    }
    await expect(log.next('error')).resolves.toEqual(ERROR_CODES.rate_limited);
    expect(room.connection.isOpen).toBe(true);
    await room.leave();
  });

  it('steps the sim at the configured tick rate and projects the tick', async () => {
    const { room } = await joinAs(harness, harness.characters.add());
    await eventually(() => expect(stateOf(room).tick).toBeGreaterThanOrEqual(2), 2000);
    await room.leave();
  });
});

describe('ZoneRoom singleton', () => {
  const token = (character: { accountId: string }) => harness.tokens.issue(character.accountId);

  it.each(['create', 'join', 'joinById'] as const)(
    'refuses the matchmaking method %s (only joinOrCreate/reconnect are exposed)',
    async (method) => {
      const a = harness.characters.add();
      const pa = await joinAs(harness, a);
      await pa.log.next('self');
      const res = await fetch(`${baseUrl}/matchmake/${method}/${ZONE_ROOM_NAME}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          protocolVersion: PROTOCOL_VERSION,
          accessToken: token(a),
          characterId: a.id,
        }),
      });
      expect(res.ok).toBe(false);
      expect(await matchMaker.query({ name: ZONE_ROOM_NAME })).toHaveLength(1);
      // The first connection was never replaced by a copy in another room.
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(pa.room.connection.isOpen).toBe(true);
      expect(pa.log.all('error')).toEqual([]);
      await pa.room.leave();
    },
  );

  it('puts every join into the one zone room and keeps it running without players', async () => {
    const pa = await joinAs(harness, harness.characters.add({ name: 'Alfa' }));
    const pb = await joinAs(harness, harness.characters.add({ name: 'Beta' }));
    expect(pb.room.roomId).toBe(pa.room.roomId);
    await Promise.all([pa.room.leave(), pb.room.leave()]);
    await new Promise((resolve) => setTimeout(resolve, 200));
    const rooms = await matchMaker.query({ name: ZONE_ROOM_NAME });
    expect(rooms.map((room) => room.roomId)).toEqual([pa.room.roomId]);
  });

  it('refuses to create a second instance of the zone room', async () => {
    const pa = await joinAs(harness, harness.characters.add());
    await expect(matchMaker.createRoom(ZONE_ROOM_NAME, {})).rejects.toThrow();
    expect(await matchMaker.query({ name: ZONE_ROOM_NAME })).toHaveLength(1);
    await pa.room.leave();
  });
});

describe('ZoneRoom client commands', () => {
  it('never enqueues a client command with actor null (not spawned or replaced)', async () => {
    const a = harness.characters.add();
    const pa = await joinAs(harness, a);
    const self = await pa.log.next<SelfMessage>('self');
    const room = serverRoom(pa.room.roomId) as unknown as {
      sim: { enqueue: (command: unknown) => void };
      clients: Array<{ sessionId: string }>;
      handleMessage: (client: unknown, type: string, payload: unknown) => void;
    };
    const enqueue = vi.spyOn(room.sim, 'enqueue').mockImplementation(() => {});

    const unbound = {
      sessionId: 'unbound',
      userData: { characterId: randomUUID() },
      send: vi.fn(),
    };
    room.handleMessage(unbound, 'move_to', { x: 1, z: 2 });
    room.handleMessage(unbound, 'stop', {});
    expect(enqueue).not.toHaveBeenCalled();
    // Dropped silently: no error and no move_rejected for a client without a character.
    expect(unbound.send).not.toHaveBeenCalled();

    const client = room.clients.find((c) => c.sessionId === pa.room.sessionId);
    room.handleMessage(client, 'move_to', { x: 1, z: 2, seq: 4 });
    room.handleMessage(client, 'stop', {});
    expect(enqueue).toHaveBeenNthCalledWith(1, {
      type: MOVEMENT_COMMANDS.moveTo,
      actor: self.entityId,
      payload: { x: 1, z: 2, seq: 4 },
    });
    expect(enqueue).toHaveBeenNthCalledWith(2, {
      type: MOVEMENT_COMMANDS.stop,
      actor: self.entityId,
      payload: {},
    });
    enqueue.mockRestore();
    await pa.room.leave();
  });
});

describe('GET /health', () => {
  it('reports ok with the app version when the database answers', async () => {
    const res = await fetch(`${baseUrl}/health`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      status: 'ok',
      version: harness.deps.serverVersion,
      db: 'ok',
    });
  });

  it('returns 503 when the database is down', async () => {
    dbUp = false;
    // The answer of a moment ago holds for a second (health.test.ts).
    const res = await vi.waitFor(
      async () => {
        const answer = await fetch(`${baseUrl}/health`);
        expect(answer.status).toBe(503);
        return answer;
      },
      { timeout: 3000, interval: 100 },
    );
    expect(await res.json()).toEqual({
      status: 'degraded',
      version: harness.deps.serverVersion,
      db: 'down',
    });
  });

  it('does not expose /metrics on the game port', async () => {
    expect((await fetch(`${baseUrl}/metrics`)).status).toBe(404);
  });
});
