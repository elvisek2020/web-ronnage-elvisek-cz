/** Bump on any incompatible change of messages, join options or state shape. */
export const PROTOCOL_VERSION = 1;

/** Colyseus room name of the zone room (server `define`, client `joinOrCreate`). */
export const ZONE_ROOM_NAME = 'zone';

/**
 * Path prefix under which the Colyseus endpoint is reachable through the public entrypoint
 * (nginx in prod, Vite proxy in dev). The prefix is stripped before reaching the server.
 * Client: `new Client(`${location.origin}${COLYSEUS_PATH_PREFIX}`)`.
 */
export const COLYSEUS_PATH_PREFIX = '/ws';
