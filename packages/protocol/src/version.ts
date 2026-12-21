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
/**
 * v6 (M4.5, ADR 0016): C->S `move_to.run?` and the new `set_run {run}` (running, rate limit 4/s);
 * S->C `run_state {run, locked}` and the optional `path.retimed` (a running path re-timed after a
 * walk/run change, same `seq`, no new A*); mob state gains `aggressive` and `targetId`. Clients and
 * server deploy together; a v5 client gets 4001 and reloads. Other S->C additions developed in
 * parallel (P1 `server_notice`) ride on this bump.
 */
/**
 * v7 (combined release of M4.6 and M4.7; both milestones set exactly 7, one shared bump):
 * M4.6 (ADR 0022) adds C->S `steer {angle, seq, run?}` (keyboard steering, rate limit 20/s), S->C
 * `steer_ack {seq, steps, tick, x, z, active, ended?}` and `welcome.runFactor`. M4.7 (ADR 0023,
 * ADR 0024) changes C->S `chat` to `{channel: 'say'|'zone', text} | {channel: 'whisper', to, text}`
 * and adds `gm_command`, `block`, `unblock`, `report_player`; S->C `chat_message`,
 * `chat_rejected`, `chat_status`, `gm_result`, `block_list`, `social_result` and the first real
 * `system_msg`; join rejection / kick codes 4008 `banned` and 4009 `kicked`. A v6 client gets 4001
 * and reloads.
 */
export const PROTOCOL_VERSION = 7;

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
