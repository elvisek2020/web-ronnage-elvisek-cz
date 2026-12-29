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
/**
 * v8 (M4.8, ADR 0025): C->S `sit {sit}` (rate limit 2/s), S->C `sit_state {sitting, regenFactor,
 * reason?}` and `sit_rejected {reason, i18nKey}`; player state gains `sitting` (incompatible
 * state change, others see the seated pose). The mouse scheme of M4.8 (left click on a mob
 * attacks) is client only. M4.8 was never released on its own: its v8 ships inside the v9 bump.
 */
/**
 * v9 (one shared bump of the night release: M4.8 + P1.2 + M5 + M7; production is v7, v8 was
 * never released, everybody sets exactly 9): all v8 changes of M4.8 above, plus P1.2 (ADR 0026)
 * adds S->C `server_notice {kind, i18nKey, params?, shutdownAt?, remainingMs?, reason?}`
 * (announced maintenance, ./maintenance.ts), the join rejection / close reason 4010
 * `maintenance` and the additive `GET /api/meta` field `maintenance`. M5 (ADR 0027, ADR 0028,
 * docs/milestones/M5.md §3) adds C->S `loot_pickup`, `loot_pickup_nearest`, `item_equip`,
 * `item_unequip`, `item_move`, `item_destroy`, `item_use` (inventory.ts; the unused placeholders
 * `pickup`/`equip`/`unequip` are gone) and the GM command `give`; S->C `inventory`,
 * `inventory_delta` (new shape), `inventory_rejected`, `loot_rejected`; state: the AOI-filtered
 * `loot` map (`LootState`), player `weapon`/`offhand`, mob `rare`.
 * M7 (ADR 0031, ADR 0032, docs/milestones/M7.md §3) adds C->S `skill_use {skillId, targetId?,
 * seq?}` (5/s) and `hotbar_set {slot, entry|null}` (4/s); S->C `skills`, `cooldowns`,
 * `skill_rejected`, `cast`, `cast_end`, `effects`, `hotbar`, `hotbar_rejected`; `combat_events`
 * entries gain optional `heal` / `periodic` (skill hits use the existing `skill` field); player
 * state gains `casting`, `castMs`, `targetId`, mob state `casting`, `castMs`. A v7 or v8 client
 * gets 4001 and reloads.
 */
/**
 * v10 (M4.10, docs/milestones/M4.10.md §3, ADR 0035–0037; production runs v9): the hotbar entry
 * union gains `{type: 'item', id}` (hotbar-items.ts; an S->C `hotbar` a v9 client would reject) and
 * the `hotbar_rejected` reason `not_usable`; C->S `set_auto_loot {on}` (auto-loot.ts, rate limit
 * 2/s); loot state gains `expiring` (incompatible state change); `loot_rejected.auto?`; GM commands
 * `who`, `maintenance_announce {inS, reason?}`, `maintenance_cancel` with their reject reasons and
 * success keys, and S->C `gm_who` (admin.ts). Developed in parallel with M4.9; the integrator makes
 * both milestones share this one bump. A v9 client gets 4001 and reloads.
 */
/**
 * v11 (M6, docs/milestones/M6.md §1, §8, ADR 0049, ADR 0050): the only bump of M6, M6.1 and M6.3.
 * NPC dialogue and shops (npc.ts): C->S `npc_interact`, `npc_choose`, `npc_close`, `shop_buy`,
 * `shop_sell` (new shapes, the never used v10 placeholders are gone), `shop_buyback`; S->C
 * `npc_dialogue`, `npc_closed`, `npc_rejected`, `shop_open`, `shop_buyback_list`, `shop_rejected`.
 * Inventory reasons `shop_buy`, `shop_sell`, `shop_buyback` and `quest_reward` (written by M6.1; an
 * unknown reason would leave a revision gap in an older tab). Join option `contentHash`: a client
 * built from other content gets 4001 like an outdated one. State positions span 0–2048 m
 * (`STATE_POSITION_MAX_M`, incompatible state change; ~3.1 cm steps).
 * M6.1 (quests.ts, ADR 0051) adds C->S `quest_accept`, `quest_turn_in`, `quest_abandon`, `quest_use` and
 * S->C `quest_log`, `quest_update`, `quest_completed`, `quest_rejected`, `quest_use_state`: additive.
 * M4.16 adds S->C `skill_approach` (skills.ts) and `server_perf` (server-perf.ts): additive.
 * M4.19 (ADR 0064, ADR 0065) adds the GM commands `bots_*`, S->C `gm_bots` and `gm_bots_reports` (bots.ts),
 * optional fields of `gm_who` and `server_perf`, the social reject reason `bot` and the last field `bot` of
 * the player state (Schema reflection: an older client ignores it): additive.
 * After it `map_watch` and S->C `gm_map` (staff-map.ts): additive.
 * M6.5 (ADR 0083–0086) adds, each with its feature: C->S `chest_*` (chest.ts) and `set_look` (look.ts), `npc_interact.open?`,
 * S->C `chest_open`, `chest_delta`, `chest_rejected`, `walkers`, `walker_state`, the last field `worn` of the player state,
 * `gear?` of the character list, and new values in the reasons of `inventory_delta`, `npc_rejected`, `npc_closed` and in the
 * kinds of a dialogue option. An older tab would drop a value it does not know (a revision gap in the bag), but in
 * production it is refused before that: other content = another `contentHash` = 4001. Therefore no bump.
 * R2.3 adds the kind `chain` and five optional fields of `event_state`, `event_reward.partial?`, `event_stop.eventId?` and S->C
 * `event_aftermath` (event-chains.ts): additive.
 * R2.4 adds C->S `portal_use` (portals.ts) and `encounter_start`, S->C `encounter_state`, `encounter_rejected` and
 * `encounter_fighters` (encounters.ts), `travel_state.portal?` and two reasons of `travel_rejected`: additive.
 * R3 adds C->S `branch_choose` and `branch_learn`, S->C `branch_state` and `branch_rejected` (branches.ts), the `gm_command` `answer`, the last
 * field `answer` of the player state: additive.
 * V3 adds C->S `buckle_temper`, S->C `buckles` and `buckle_rejected` (buckles.ts), the reason `temper` of `inventory_delta` and the last field
 * `buckles` of the player state: additive, nothing of it is said while the content keeps buckles asleep.
 * D1 adds C->S and S->C `party_*` (party.ts) and `travel_state.meet?`: additive, nothing of it is said while the content keeps the bond asleep.
 * D2 adds C->S `companion` and S->C `companion_state`, `companion_body`, `companion_pebble`, `companion_brought`, `companion_rejected` (companions.ts): additive, nothing of it is
 * said while the content keeps companions asleep.
 * K1 adds S->C `companion_food` and `watches` of `companion_state`: additive, nothing of it is said without `balance.companions.food`.
 */
export const PROTOCOL_VERSION = 11;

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
