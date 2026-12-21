/** Bump on any incompatible change of messages, join options or state shape. */
/** v2 (M1): join options carry `accessToken` + `characterId`; zone state has `players`. */
/**
 * v3 (M2): `move_to.seq`, `stop`, S->C `path` / `move_rejected`, `welcome.playerSpeedMps`;
 * player state has quantised `x`/`z`/`heading` + `moving`, and `players` is AOI-filtered.
 */
/**
 * v4 (M3): `target {entityId|null}`, `attack.seq`, `respawn`; S->C `combat_events` (batched,
 * replaces the unused `combat_event`), `vitals`, `auto_attack`, `combat_rejected`, `died`;
 * `move_rejected` reason `immobile`; player state `level`/`hpPct`/`dead`; AOI-filtered `mobs`.
 */
/**
 * M4 adds S->C `progress`, `stats` and gives the never-sent `xp_gain` its payload; all additive
 * (old clients ignore unknown messages, no C->S, join or state change), so the version stays 4.
 */
/**
 * M4.1 adds the join rejection 4007 `email_not_verified` and HTTP-only changes (new routes, new
 * response fields); join options, messages and state are unchanged, so the version stays 4
 * (ADR 0011 §8).
 */
/**
 * M4.2 adds the optional `path.partial` flag and the `move_rejected` reason `detour`
 * (`error.move_detour`); `too_far` now means only the straight-line limit. S->C only and
 * additive (no C->S, join or state change; an older client shows the i18n key it is sent), so the
 * version stays 4 (ADR 0012).
 */
/**
 * v5 (M4.3, ADR 0015): player state gains `appearance` (encoded customisation, `encodeAppearance`);
 * `POST /api/characters` accepts `appearance`, the character summary and `/api/meta` carry it.
 * Join options and messages are unchanged. A v4 client gets 4001 and reloads (client and server
 * deploy together; the reload also fetches the new models).
 */
export const PROTOCOL_VERSION = 5;

/** Colyseus room name of the zone room (server `define`, client `joinOrCreate`). */
export const ZONE_ROOM_NAME = 'zone';

/**
 * Path prefix under which the Colyseus endpoint is reachable through the public entrypoint
 * (nginx in prod, Vite proxy in dev). The prefix is stripped before reaching the server.
 * Client: `new Client(`${location.origin}${COLYSEUS_PATH_PREFIX}`)`.
 */
export const COLYSEUS_PATH_PREFIX = '/ws';

/**
 * Path prefix of the HTTP API (auth, characters). Unlike `/ws` it is NOT stripped: nginx and the
 * Vite proxy forward `/api/*` unchanged to the server, which mounts its router at `/api`.
 */
export const API_PATH_PREFIX = '/api';
