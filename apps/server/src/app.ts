import { matchMaker, Server } from '@colyseus/core';
import { API_PATH_PREFIX, ZONE_ROOM_NAME } from '@ronnage/protocol';
import { createHealthHandler } from './health';
import { createApiRouter } from './http/api';
import { disableColyseusCors } from './http/cors';
import type { ApiDeps } from './http/types';
import { defineZoneRoom, type ZoneRoomDeps } from './rooms/ZoneRoom';
import { GameTransport } from './transport';

/** FROZEN for the M1 build phase: `api` stays optional so room-only tests can omit it. */
export interface GameServerDeps extends ZoneRoomDeps {
  pingDb: () => Promise<boolean>;
  /** Install SIGTERM/SIGINT handlers that dispose rooms and exit (off in tests). */
  gracefulShutdown: boolean;
  /** HTTP API (auth, characters) under `/api`; when omitted, `/api/*` is not mounted. */
  api?: ApiDeps;
}

/**
 * Matchmaking methods reachable over HTTP (`/matchmake/<method>/<room>`). Colyseus exposes
 * `create`, `join` and `joinById` too; `create` would let any authenticated client open extra
 * zone rooms (split world, a character present twice, unbounded sim loops). The client only uses
 * `joinOrCreate` and the SDK's `reconnect` (ADR 0006 §7).
 */
export const EXPOSED_MATCHMAKE_METHODS = ['joinOrCreate', 'reconnect'] as const;

/**
 * Colyseus server with the zone room, `GET /health` and the `/api` router on the game port. Not
 * listening yet: call `listen()`. Cross-origin access is disabled (see http/cors.ts). `/metrics` is deliberately not mounted here (see metrics/server.ts).
 */
export function createGameServer(deps: GameServerDeps): Server {
  const { pingDb, gracefulShutdown, api, ...roomDeps } = deps;
  disableColyseusCors();
  matchMaker.controller.exposedMethods = [...EXPOSED_MATCHMAKE_METHODS];
  const server = new Server({
    transport: new GameTransport(deps.metrics),
    greet: false,
    gracefullyShutdown: gracefulShutdown,
    logger: deps.logger.child({ component: 'colyseus' }),
    express: (app) => {
      app.disable('x-powered-by');
      app.get('/health', createHealthHandler({ version: deps.serverVersion, pingDb }));
      // M4.2 §7.2: the API shares the room's save barrier (GET /api/characters after a leave).
      if (api) {
        // P1.2: and the maintenance monitor (GET /api/meta `maintenance`).
        app.use(
          API_PATH_PREFIX,
          createApiRouter({
            ...api,
            saveBarrier: roomDeps.saveBarrier,
            // M4.11 (ADR 0042): and the character deletion gate (409 while in the zone).
            ...(roomDeps.characterGate ? { characterGate: roomDeps.characterGate } : {}),
            ...(roomDeps.maintenance ? { maintenance: roomDeps.maintenance } : {}),
          }),
        );
      }
    },
  });
  server.define(ZONE_ROOM_NAME, defineZoneRoom(roomDeps));
  return server;
}

/**
 * `Server.listen` of Colyseus that also fails: by itself it never answers when the port is taken, and the process
 * would stay up without a game.
 */
export async function listen(server: Server, port: number, host: string): Promise<void> {
  const http = server.transport.server;
  let refuse: (error: Error) => void = () => {};
  const refused = new Promise<never>((_, reject) => (refuse = reject));
  http?.once('error', refuse);
  try {
    await Promise.race([server.listen(port, host), refused]);
  } finally {
    http?.off('error', refuse);
  }
}
