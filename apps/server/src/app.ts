import { Server } from '@colyseus/core';
import { WebSocketTransport } from '@colyseus/ws-transport';
import { ZONE_ROOM_NAME } from '@ronnage/protocol';
import { createHealthHandler } from './health';
import { defineZoneRoom, type ZoneRoomDeps } from './rooms/ZoneRoom';

export interface GameServerDeps extends ZoneRoomDeps {
  pingDb: () => Promise<boolean>;
  /** Install SIGTERM/SIGINT handlers that dispose rooms and exit (off in tests). */
  gracefulShutdown: boolean;
}

/**
 * Colyseus server with the zone room and `GET /health` on the game port. Not listening yet:
 * call `listen()`. `/metrics` is deliberately not mounted here (see metrics/server.ts).
 */
export function createGameServer(deps: GameServerDeps): Server {
  const { pingDb, gracefulShutdown, ...roomDeps } = deps;
  const server = new Server({
    transport: new WebSocketTransport(),
    greet: false,
    gracefullyShutdown: gracefulShutdown,
    logger: deps.logger.child({ component: 'colyseus' }),
    express: (app) => {
      app.disable('x-powered-by');
      app.get('/health', createHealthHandler({ version: deps.serverVersion, pingDb }));
    },
  });
  server.define(ZONE_ROOM_NAME, defineZoneRoom(roomDeps));
  return server;
}
