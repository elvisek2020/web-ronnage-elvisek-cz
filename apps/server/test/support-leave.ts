/**
 * Helpers for the M4.2 §7.2 tests (finding 7: fresh character list right after leaving the
 * world): one game server with the zone room AND the HTTP API on an ephemeral port, plus the
 * player flow register → login → create → join → level up → leave. No real-looking personal data.
 */
import type { AddressInfo } from 'node:net';
import type { Server } from '@colyseus/core';
import { ColyseusTestServer } from '@colyseus/testing';
import {
  API_ROUTES,
  CharacterListResponseSchema,
  CreateCharacterResponseSchema,
  type LevelUpMessage,
  PROTOCOL_VERSION,
  type SelfMessage,
  SessionResponseSchema,
  ZONE_ROOM_NAME,
} from '@ronnage/protocol';
import { expect } from 'vitest';
import { createGameServer, type GameServerDeps } from '../src/app';
import {
  LEVEL_UP_MOB,
  request,
  type RequestOptions,
  testEmail,
  testPassword,
} from './support-http';
import { eventually, type JoinedRoom, MessageLog, mobsOf } from './support-room';

export interface CombinedServer {
  readonly server: Server;
  readonly colyseus: ColyseusTestServer;
  readonly baseUrl: string;
  call(method: string, path: string, options?: RequestOptions): ReturnType<typeof request>;
}

/** Starts room + API (`deps.api` must be set) on port 0 with an SDK client. */
export async function startCombinedServer(deps: GameServerDeps): Promise<CombinedServer> {
  const server = createGameServer(deps);
  await server.listen(0, '127.0.0.1');
  const { port } = server.transport.server?.address() as AddressInfo;
  // ColyseusTestServer builds its SDK endpoint from `server.port` (0 after listen(0)).
  (server as unknown as { port: number }).port = port;
  const baseUrl = `http://127.0.0.1:${port}`;
  return {
    server,
    colyseus: new ColyseusTestServer(server),
    baseUrl,
    call: (method, path, options = {}) => request(baseUrl, method, path, options),
  };
}

export interface TestPlayer {
  readonly accountId: string;
  readonly bearer: string;
  readonly characterId: string;
}

/** Registers, logs in and creates a warden through the HTTP API. */
export async function createPlayer(
  server: CombinedServer,
  name: string,
  ip = '203.0.113.42',
): Promise<TestPlayer> {
  const email = testEmail('leave');
  const password = testPassword();
  const registered = await server.call('POST', API_ROUTES.register, {
    body: { email, password },
    ip,
  });
  expect(registered.status).toBe(201);
  const login = await server.call('POST', API_ROUTES.login, { body: { email, password }, ip });
  expect(login.status).toBe(200);
  const session = SessionResponseSchema.parse(login.body);
  const bearer = session.accessToken;
  const created = await server.call('POST', API_ROUTES.characters, {
    body: { name, classId: 'class.warden' },
    bearer,
    ip,
  });
  expect(created.status).toBe(201);
  return {
    accountId: session.account.id,
    bearer,
    characterId: CreateCharacterResponseSchema.parse(created.body).character.id,
  };
}

/** Level of the character in `GET /api/characters`. */
export async function listedLevel(
  server: CombinedServer,
  player: TestPlayer,
): Promise<number | undefined> {
  const list = await server.call('GET', API_ROUTES.characters, { bearer: player.bearer });
  expect(list.status).toBe(200);
  return CharacterListResponseSchema.parse(list.body).characters.find(
    (c) => c.id === player.characterId,
  )?.level;
}

/**
 * Joins the zone and kills LEVEL_UP_MOB (level 1 → 2). By default it then waits until the fight is
 * over (out_of_combat_s 0.5 in levelUpHttpContent); `waitOutOfCombat: false` returns right after
 * `level_up`, so a leave starts a combat-logout linger.
 */
export async function joinAndLevelUp(
  server: CombinedServer,
  player: TestPlayer,
  { waitOutOfCombat = true }: { waitOutOfCombat?: boolean } = {},
): Promise<JoinedRoom> {
  const room = await server.colyseus.sdk.joinOrCreate(ZONE_ROOM_NAME, {
    protocolVersion: PROTOCOL_VERSION,
    accessToken: player.bearer,
    characterId: player.characterId,
  });
  room.reconnection.enabled = false;
  const log = new MessageLog(room);
  await log.next<SelfMessage>('self');
  let mobId = 0;
  await eventually(() => {
    const mob = mobsOf(room).find((m) => m.templateId === LEVEL_UP_MOB.id && !m.dead);
    expect(mob).toBeDefined();
    mobId = mob!.id;
  });
  room.send('attack', { entityId: mobId, seq: 1 });
  await expect(log.next<LevelUpMessage>('level_up', 1, 10_000)).resolves.toEqual({ level: 2 });
  // Out of combat (out_of_combat_s 0.5 in levelUpHttpContent): the leave despawns at once.
  if (waitOutOfCombat) await new Promise((resolve) => setTimeout(resolve, 1000));
  return room;
}
