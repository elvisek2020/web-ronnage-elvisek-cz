import { collectDefaultMetrics, Counter, Gauge, Histogram, Registry } from '@prometheus-io/client';
import { type BotMetrics, createBotMetrics } from './bot-metrics'; // M4.19
import { createChestMetrics, type ChestMetrics } from './chest-metrics'; // M6.5
import { createNpcMetrics, type NpcMetrics } from './npc-metrics'; // M6
import { createQuestMetrics, type QuestMetrics } from './quest-metrics'; // M6.1
import { createCompanionMetrics, type CompanionMetrics } from './companions'; // D2
import { createEncounterMetrics, type EncounterMetrics } from './encounter-metrics'; // R2.4
import { createGuestMetrics, type GuestMetrics } from './guest-metrics'; // G1
import { createPartyMetrics, type PartyMetrics } from './party-metrics'; // D1
import { type ConnectionMetrics, createConnectionMetrics } from './connection-metrics';
import { type ComfortMetrics, createComfortMetrics } from './comfort-metrics'; // M4.15
import { createWorldMetrics, type WorldMetrics } from './world-metrics'; // M6.2

/** Prometheus metrics of one server process (own registry, so tests can create many). */
export interface ServerMetrics extends GuestMetrics {
  readonly registry: Registry;
  /** Wall time of one simulation step incl. state projection. */
  readonly tickDuration: Histogram<'zone'>;
  /** Connected clients across all rooms. */
  readonly ccu: Gauge;
  /** Client messages received; per-second rate = `rate(ronnage_msgs_in_total[1m])`. */
  readonly msgsIn: Counter;
  /** Rejected client messages (schema failures, unknown types). */
  readonly msgsInvalid: Counter;
  /** Client messages dropped by the per-type rate limits. */
  readonly msgsRateLimited: Counter;
  /** Bytes sent to clients; placeholder until transport-level accounting lands (M6). */
  readonly bytesOut: Counter;
  readonly entitiesPerZone: Gauge<'zone'>;

  // --- M1: auth, characters, zone joins (label values are fixed enums, never user data) ---
  /** result: ok | invalid_request | email_taken | rate_limited | error */
  readonly authRegistrations: Counter<'result'>;
  /** result: ok | invalid_request | invalid_credentials | banned | rate_limited | error */
  readonly authLogins: Counter<'result'>;
  /**
   * result: ok | expired | reuse | conflict | invalid_request (missing CSRF header) |
   * rate_limited | error. A banned or deleted account counts as `expired`.
   */
  readonly authRefreshes: Counter<'result'>;
  /**
   * HTTP requests rejected by a rate limit; route: register | login | refresh | characters |
   * verify_email | resend_verification (M4.1) | password_reset_request | password_reset_confirm |
   * bug_report (P1) | characters_delete (M4.11)
   */
  readonly httpRateLimited: Counter<'route'>;
  /**
   * result: ok | invalid_request | class_unknown | appearance_invalid (M4.3) | invalid | reserved |
   * taken | limit | rate_limited | email_not_verified (M4.1) | error (only authenticated requests
   * are counted)
   */
  readonly charactersCreated: Counter<'result'>;
  /**
   * M4.11 (ADR 0042): `DELETE /api/characters/:id` attempts. result: ok | invalid_request |
   * confirm_mismatch | not_found | online | rate_limited | email_not_verified | error
   */
  readonly charactersDeleted: Counter<'result'>;
  /**
   * result: ok | outdated | invalid | unauthorized | email_not_verified (M4.1) | banned (M4.7) |
   * maintenance (P1.2) | character_not_found | duplicate | error
   */
  readonly zoneJoins: Counter<'result'>;
  /** M6: joins refused with 4001 because the client was built from other content (`contentHash`). */
  readonly joinRejectedContent: Counter;
  /** Older connections kicked because the same character joined again. */
  readonly duplicateKicks: Counter;
  /** Successful reconnections within RECONNECT_WINDOW_S. */
  readonly reconnects: Counter;
  /** Character state saves; trigger: leave | autosave | shutdown, result: ok | conflict | error */
  readonly characterSaves: Counter<'trigger' | 'result'>;

  // --- M2: movement and AOI ---
  /** Wall time of one A* search (sim profiler section `movement.path_search`). */
  readonly pathSearchDuration: Histogram<'zone'>;
  /** A* node expansions of successful searches (`movement.started.searchNodes`). */
  readonly pathSearchNodes: Histogram<'zone'>;
  /**
   * Movement intents by outcome; result: ok | route | leg | partial | invalid | out_of_bounds | blocked |
   * too_far | detour | unreachable | busy | immobile (one per `move_to` command outcome). M4.2
   * (ADR 0012): `partial` = a path cut to `max_path_length_m` (not counted as `ok`), `too_far` =
   * straight line only, `detour` = path longer than the search limit. M4.15 (ADR 0048): `route` =
   * the click started a long walk, `leg` = a next leg planned while walking (no `move_to`).
   */
  readonly pathSearches: Counter<'result'>;
  /** AOI cells that hold at least one entity (`aoiStats(world).occupiedCells`). */
  readonly aoiCells: Gauge<'zone'>;
  /** AOI visibility changes mirrored into client views; kind: entered | left */
  readonly aoiEvents: Counter<'kind'>;

  // --- M3: mobs, combat, death ---
  /** Mobs of the zone without `vitals.dead` (sampled after every step). */
  readonly mobsAlive: Gauge<'zone'>;
  /** Resolved swings (`combat.attack_resolved`); kind: hit | crit | miss */
  readonly combatEvents: Counter<'kind'>;
  /** Wall time of one `ai.think` run (sim profiler section `ai.think`). */
  readonly aiTickDuration: Histogram<'zone'>;
  /** Deaths (`vitals.died`); kind: player | mob */
  readonly deaths: Counter<'kind'>;
  /**
   * `combat_rejected` messages sent; reason: invalid | not_found | out_of_range | not_attackable |
   * target_dead | dead | not_dead
   */
  readonly combatRejected: Counter<'reason'>;

  // --- M4: experience and levels ---
  /** XP points given to players (`progression.xp_gained`, after the level modifier). */
  readonly xpAwarded: Counter;
  /** Level-up events (`progression.leveled_up`; one per grant, also for several levels). */
  readonly levelUps: Counter;

  // --- M4.1: e-mail verification ---
  /**
   * POST /api/auth/verify-email; result: verified | already_verified | invalid | expired | taken (G1) |
   * invalid_request | rate_limited | error
   */
  readonly emailVerifications: Counter<'result'>;
  /**
   * Verification e-mail requests (resend endpoint, registration, login/refresh auto-send); trigger:
   * register | login | refresh | resend | guest (G1: the link he asked for), result: sent | already_verified | not_required | guest |
   * cooldown | daily_limit | error. Login and refresh only count when they try to send.
   */
  readonly verificationSends: Counter<'trigger' | 'result'>;
  /** Outgoing e-mails by kind (`verify_email`, `reset_password`) and result: ok | logged | skipped | error */
  readonly mailsSent: Counter<'kind' | 'result'>;

  // --- M4.5: running (ADR 0016) ---
  /** Running paths re-timed by a walk/run switch (`movement.retimed`, sent as `path {retimed}`). */
  readonly pathRetimes: Counter;
  /** Combat lockouts that started (`locomotion.run_changed` with `lockStarted: true`). */
  readonly runLockouts: Counter;
  // --- P1: operations (docs/milestones/P1.md §8) ---
  /**
   * POST /api/auth/password-reset/request; result: sent | invalid_email | unknown_account | banned |
   * cooldown | daily_limit | disabled | invalid_request | rate_limited | error. The HTTP answer is
   * 204 for all but invalid_request / rate_limited.
   */
  readonly passwordResetRequests: Counter<'result'>;
  /**
   * POST /api/auth/password-reset/confirm; result: ok | invalid | expired | password_invalid |
   * invalid_request | rate_limited | error
   */
  readonly passwordResets: Counter<'result'>;
  /** POST /api/bug-report; result: ok | invalid_request | rate_limited | error */
  readonly bugReports: Counter<'result'>;
  /**
   * Rows deleted by the housekeeping job; kind: bug_report | password_reset_token | player_report |
   * telemetry_heat (P1.2) | loot_claim (M5) | quest_contract (M6.1) | session | guest | guest_claim (G1)
   */
  readonly housekeepingDeleted: Counter<'kind'>;
  /** Housekeeping runs; result: ok | error */
  readonly housekeepingRuns: Counter<'result'>;
  // --- M4.6: keyboard steering (ADR 0022) ---
  /** Steering intents that started (`movement.steer_started`: inactive -> active). */
  readonly steerStarted: Counter;
  /** Steering intents that ended (`movement.steer_ended`); reason: released | expired | immobile | superseded */
  readonly steerEnded: Counter<'reason'>;
  /** `steer_ack` messages sent to owners. */
  readonly steerAcks: Counter;

  // --- M4.7: chat and moderation (label values are fixed enums, never user data) ---
  /** Delivered chat messages; channel: say | zone | whisper */
  readonly chatMessages: Counter<'channel'>;
  /** Refused chat messages; reason: `CHAT_REJECT_REASONS` keys */
  readonly chatRejected: Counter<'reason'>;
  /** `system_msg` announcements sent to a zone (GM announce). */
  readonly chatAnnouncements: Counter;
  /**
   * GM commands; cmd: `GM_COMMAND_NAMES`, result: ok | forbidden | not_found | protected | self |
   * teleport_failed | error
   */
  readonly gmCommands: Counter<'cmd' | 'result'>;
  /** Block list changes; action: block | unblock, result: ok | already | limit | not_blocked | not_found | self | error */
  readonly blockChanges: Counter<'action' | 'result'>;
  /** Player reports; result: ok | not_found | self | limit | error */
  readonly playerReports: Counter<'result'>;
  /** Connections closed by moderation; reason: kick | ban */
  readonly moderationKicks: Counter<'reason'>;
  /** Moderation poll runs; result: ok | error */
  readonly moderationPolls: Counter<'result'>;

  // --- M4.8: resting (ADR 0025) ---
  /** `sit` intents processed by the sim; result: ok | invalid | dead | in_combat */
  readonly sitRequests: Counter<'result'>;
  /** Seated characters that stood up; reason: command | action | attacked | died */
  readonly standUps: Counter<'reason'>;
  /**
   * M4.9 (docs/milestones/M4.9.md §6.4): movement intents refused because the character sits
   * ("stand up first"); intent: move | steer | attack | pickup | skill (M4.16)
   */
  readonly standFirstRefusals: Counter<'intent'>;

  // --- P1.2: announced maintenance (ADR 0026, docs/milestones/P1.2.md §7) ---
  /** 0 = no open window, 1 = scheduled (countdown), 2 = closed (joins refused with 4010). */
  readonly maintenanceState: Gauge;
  /** `server_notice` broadcasts (one per broadcast, not per client); kind: `SERVER_NOTICE_KINDS` */
  readonly maintenanceNotices: Counter<'kind'>;
  /** Wall time of a maintenance drain (despawn every character, final saves, close connections). */
  readonly maintenanceDrainDuration: Histogram;
  /** Maintenance window polls (MaintenanceMonitor); result: ok | error */
  readonly maintenancePolls: Counter<'result'>;

  // --- P1.2: server telemetry from the sim EventBus (low cardinality, no per-user labels) ---
  /** Level-ups by the level reached, in bands of five; band: 2-5 | 6-10 | 11-15 | 16-20 */
  readonly levelUpsByBand: Counter<'band'>;
  /** Player deaths (`vitals.died` of a player entity); cause: mob | other */
  readonly playerDeaths: Counter<'cause'>;
  /**
   * Newcomer funnel, one increment per account/character reaching a step; step:
   * `NEWCOMER_FUNNEL_STEPS` (account_created | email_verified | character_created | first_kill |
   * level_2 | level_5)
   */
  readonly newcomerFunnel: Counter<'step'>;
  /** Length of a play session in seconds (`presence.player_entered` → `presence.player_left`). */
  readonly sessionDuration: Histogram;
  /** Live players per zone area (sampled every TELEMETRY_SAMPLE_INTERVAL_S); area: area id | none */
  readonly playersByArea: Gauge<'zone' | 'area'>;
  /** Player position samples added to the heat map (each = one player for one sample interval). */
  readonly telemetryHeatSamples: Counter;
  /** Heat map flushes to `telemetry_heat`; result: ok | error */
  readonly telemetryHeatFlushes: Counter<'result'>;

  // --- M5: loot and inventory (label values are fixed enums, never ids or names) ---
  /** Drops that fell; kind: item | currency, rarity: common | uncommon | rare | epic */
  readonly lootDropped: Counter<'kind' | 'rarity'>;
  /** Drops that left the ground; reason: picked_up | despawned | evicted */
  readonly lootRemoved: Counter<'reason'>;
  /** Refused pickups; reason: `LOOT_REJECT_REASONS` keys */
  readonly lootRejected: Counter<'reason'>;
  /** Drops on the ground now. */
  readonly lootOnGround: Gauge<'zone'>;
  /** M4.10 (ADR 0035): committed pickups; mode: auto (automatic pickup) | manual */
  readonly lootPickups: Counter<'mode'>;
  /**
   * InventoryService transactions; reason: ledger reason, result: ok | conflict | chest_conflict |
   * already_claimed | invalid_state | not_found | db_error
   */
  readonly inventoryTx: Counter<'reason' | 'result'>;
  /** Duration of one InventoryService transaction (ms), by ledger reason. */
  readonly inventoryTxDuration: Histogram<'reason'>;
  /** Refused inventory actions; action: equip | unequip | move | destroy | use, reason: keys */
  readonly inventoryRejected: Counter<'action' | 'reason'>;
  /** Currency moved; direction: in | out, reason: ledger reason */
  readonly currencyFlow: Counter<'direction' | 'reason'>;
  /** Named rare mobs spawned. */
  readonly rareSpawns: Counter;
  // --- M7: skills, effects, hotbar (ADR 0031, ADR 0032) ---
  /** Player `skill_use` intents processed by the sim; skill: content id or `unknown`; result: ok | SKILL_REJECT_REASONS */
  readonly skillUses: Counter<'skill' | 'result'>;
  /** Skills executed by mobs (AI); skill: content id */
  readonly mobSkillUses: Counter<'skill'>;
  /** Ended casts (players and mobs); result: completed | interrupted */
  readonly skillCasts: Counter<'result'>;
  /** Interrupted casts; reason: CAST_INTERRUPT_REASONS */
  readonly castInterrupts: Counter<'reason'>;
  /** Effects put on entities (refreshes included); kind: buff | debuff | dot | hot */
  readonly effectsApplied: Counter<'kind'>;
  /** `hotbar_set` requests; result: ok | HOTBAR_REJECT_REASONS */
  readonly hotbarSets: Counter<'result'>;
  // --- M5.1: events lite (ADR 0033, docs/milestones/M5.1.md §7) ---
  /** Invasions and steps of chains started; event: content id, source: schedule | gm | cli, a chain also presence | chain | restart */
  readonly eventsStarted: Counter<'event' | 'source'>;
  /** Invasions and steps of chains ended; event: content id, outcome: EVENT_OUTCOMES */
  readonly eventsEnded: Counter<'event' | 'outcome'>;
  /**
   * Invasion rewards; result: delivered | items_forfeited | inventory_failed | xp_forfeited (the
   * inventory part committed after the despawn, no rejoin within hold_s) | forfeited (hold expired)
   */
  readonly eventRewards: Counter<'result'>;
  /** Living invasion mobs of a zone (updated each step while a run exists). */
  readonly eventMobsAlive: Gauge<'zone'>;
  /** Effective XP factor of a zone (1 = no boost). */
  readonly xpBoostFactor: Gauge<'zone'>;
  /** R2.3: steps of chains that ended; chain and step: content ids, outcome: EVENT_OUTCOMES */
  readonly eventChainSteps: Counter<'chain' | 'step' | 'outcome'>;
  /** R2.3: writes of `event_chain`; result: saved | failed | timeout (the step went on without the answer) */
  readonly eventChainSaves: Counter<'result'>;
  /** R2.3: 1 while the aftermath of a chain lasts */
  readonly eventAftermath: Gauge<'chain' | 'aftermath'>;
  /** `events` CLI requests applied by the server; action: start | stop | xp, result: EventRequestResult */
  readonly eventRequests: Counter<'action' | 'result'>;
  /** M6.2: waystones, discoveries, respawn points, dormancy, A* windows (world-metrics.ts). */
  readonly world: WorldMetrics;
  /** M6: conversations and shop trades (npc-metrics.ts). */
  readonly npc: NpcMetrics;
  /** M6.5: chests (chest-metrics.ts). */
  readonly chest: ChestMetrics;
  /** M6.1: quests and daily contracts (quest-metrics.ts). */
  readonly quests: QuestMetrics;
  /** D2: whoever goes with somebody who is alone (companions.ts). */
  readonly companions: CompanionMetrics;
  /** R2.4: private fights and portals (encounter-metrics.ts). */
  readonly encounters: EncounterMetrics;
  /** M4.15: long walks and the staff test mode (comfort-metrics.ts). */
  readonly comfort: ComfortMetrics;
  /** M4.19: bots of the server (bot-metrics.ts). */
  readonly bots: BotMetrics;
  /** Connections the room ends by itself (connection-metrics.ts). */
  readonly connections: ConnectionMetrics;
  /** D1: „Družina“ (party-metrics.ts). */
  readonly party: PartyMetrics;
}

/** Tick budget at 10 Hz is 100 ms; the PRD target is p99 < 30 ms. */
const TICK_BUCKETS_MS = [0.5, 1, 2, 5, 10, 20, 30, 50, 100, 250];
/**
 * One A* search stays inside the area a path of the search limit can cover (M4.2: player clicks
 * up to max_detour_path_length_m; <= max_search_nodes, ~160 000 nodes = some 15-50 ms in the worst
 * case; typical clicks need well under 1 ms, the longest real detours 4-12 ms).
 */
const PATH_SEARCH_BUCKETS_MS = [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 25, 50];
/** One AI think pass over all mobs of a zone (includes their path searches). */
const AI_TICK_BUCKETS_MS = [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 25];
/** A* expansions; the last bucket is the M4.2 `max_search_nodes` cap (160 000). */
/** M5: one InventoryService transaction (a few queries under a row lock). */
const INVENTORY_TX_BUCKETS_MS = [0.5, 1, 2, 5, 10, 20, 50, 100, 250, 1000];
const PATH_NODE_BUCKETS = [
  10, 50, 100, 250, 500, 1000, 2500, 5000, 10000, 25000, 50000, 100000, 160000,
];

/** P1.2: a maintenance drain is bounded by MAINTENANCE_DRAIN_TIMEOUT_S (default 20 s). */
const MAINTENANCE_DRAIN_BUCKETS_MS = [50, 100, 250, 500, 1000, 2500, 5000, 10000, 20000, 30000];
/** P1.2: play sessions from one minute to a long evening. */
const SESSION_BUCKETS_S = [60, 300, 600, 1800, 3600, 7200, 14400, 28800];

export function createMetrics(): ServerMetrics {
  const registry = new Registry();
  const registers = [registry];
  collectDefaultMetrics({ register: registry, prefix: 'ronnage_' });

  return {
    registry,
    tickDuration: new Histogram({
      name: 'ronnage_tick_duration_ms',
      help: 'Duration of one zone simulation tick in milliseconds',
      labelNames: ['zone'],
      buckets: TICK_BUCKETS_MS,
      registers,
    }),
    ccu: new Gauge({
      name: 'ronnage_ccu',
      help: 'Concurrently connected clients (M4.19: without bots of the server)',
      registers,
    }),
    msgsIn: new Counter({
      name: 'ronnage_msgs_in_total',
      help: 'Client messages received',
      registers,
    }),
    msgsInvalid: new Counter({
      name: 'ronnage_msgs_invalid_total',
      help: 'Client messages rejected by validation',
      registers,
    }),
    msgsRateLimited: new Counter({
      name: 'ronnage_msgs_rate_limited_total',
      help: 'Client messages dropped by per-type rate limits',
      registers,
    }),
    bytesOut: new Counter({
      name: 'ronnage_bytes_out_total',
      help: 'Bytes sent to clients (placeholder, not yet measured)',
      registers,
    }),
    entitiesPerZone: new Gauge({
      name: 'ronnage_entities_per_zone',
      help: 'Simulated entities per zone',
      labelNames: ['zone'],
      registers,
    }),
    authRegistrations: new Counter({
      name: 'ronnage_auth_registrations_total',
      help: 'Account registration attempts by result',
      labelNames: ['result'],
      registers,
    }),
    authLogins: new Counter({
      name: 'ronnage_auth_logins_total',
      help: 'Login attempts by result',
      labelNames: ['result'],
      registers,
    }),
    authRefreshes: new Counter({
      name: 'ronnage_auth_refreshes_total',
      help: 'Refresh token exchanges by result',
      labelNames: ['result'],
      registers,
    }),
    httpRateLimited: new Counter({
      name: 'ronnage_http_rate_limited_total',
      help: 'HTTP API requests rejected by rate limits',
      labelNames: ['route'],
      registers,
    }),
    charactersCreated: new Counter({
      name: 'ronnage_characters_created_total',
      help: 'Character creation attempts by result',
      labelNames: ['result'],
      registers,
    }),
    charactersDeleted: new Counter({
      name: 'ronnage_characters_deleted_total',
      help: 'Character deletion attempts by result (M4.11)',
      labelNames: ['result'],
      registers,
    }),
    zoneJoins: new Counter({
      name: 'ronnage_zone_joins_total',
      help: 'Zone room join attempts by result',
      labelNames: ['result'],
      registers,
    }),
    joinRejectedContent: new Counter({
      name: 'ronnage_join_rejected_content_total',
      help: 'Zone joins refused because the client was built from other content (contentHash)',
      registers,
    }),
    duplicateKicks: new Counter({
      name: 'ronnage_zone_duplicate_kicks_total',
      help: 'Connections replaced by a newer login of the same character',
      registers,
    }),
    reconnects: new Counter({
      name: 'ronnage_zone_reconnects_total',
      help: 'Clients that reconnected within the reconnection window',
      registers,
    }),
    characterSaves: new Counter({
      name: 'ronnage_character_saves_total',
      help: 'Character state saves by trigger and result',
      labelNames: ['trigger', 'result'],
      registers,
    }),
    pathSearchDuration: new Histogram({
      name: 'ronnage_path_search_duration_ms',
      help: 'Duration of one A* path search in milliseconds',
      labelNames: ['zone'],
      buckets: PATH_SEARCH_BUCKETS_MS,
      registers,
    }),
    pathSearchNodes: new Histogram({
      name: 'ronnage_path_search_nodes',
      help: 'A* node expansions of successful path searches',
      labelNames: ['zone'],
      buckets: PATH_NODE_BUCKETS,
      registers,
    }),
    pathSearches: new Counter({
      name: 'ronnage_path_searches_total',
      help: 'Movement intents (move_to) by outcome',
      labelNames: ['result'],
      registers,
    }),
    aoiCells: new Gauge({
      name: 'ronnage_aoi_cells',
      help: 'Occupied area-of-interest cells per zone',
      labelNames: ['zone'],
      registers,
    }),
    aoiEvents: new Counter({
      name: 'ronnage_aoi_events_total',
      help: 'Area-of-interest visibility changes by kind',
      labelNames: ['kind'],
      registers,
    }),
    mobsAlive: new Gauge({
      name: 'ronnage_mobs_alive',
      help: 'Living mobs per zone',
      labelNames: ['zone'],
      registers,
    }),
    combatEvents: new Counter({
      name: 'ronnage_combat_events_total',
      help: 'Resolved swings by kind (hit, crit, miss)',
      labelNames: ['kind'],
      registers,
    }),
    aiTickDuration: new Histogram({
      name: 'ronnage_ai_tick_duration_ms',
      help: 'Duration of one AI think pass of a zone in milliseconds',
      labelNames: ['zone'],
      buckets: AI_TICK_BUCKETS_MS,
      registers,
    }),
    deaths: new Counter({
      name: 'ronnage_deaths_total',
      help: 'Deaths by kind (player, mob)',
      labelNames: ['kind'],
      registers,
    }),
    combatRejected: new Counter({
      name: 'ronnage_combat_rejected_total',
      help: 'Refused target/attack/respawn intents by reason',
      labelNames: ['reason'],
      registers,
    }),
    xpAwarded: new Counter({
      name: 'ronnage_xp_awarded_total',
      help: 'XP points given to players',
      registers,
    }),
    levelUps: new Counter({
      name: 'ronnage_level_ups_total',
      help: 'Level-up events of players (one per grant)',
      registers,
    }),
    emailVerifications: new Counter({
      name: 'ronnage_auth_email_verifications_total',
      help: 'E-mail verification attempts (POST /api/auth/verify-email) by result',
      labelNames: ['result'],
      registers,
    }),
    verificationSends: new Counter({
      name: 'ronnage_auth_verification_sends_total',
      help: 'Verification e-mail requests by trigger and result',
      labelNames: ['trigger', 'result'],
      registers,
    }),
    mailsSent: new Counter({
      name: 'ronnage_mails_sent_total',
      help: 'Outgoing e-mails by kind and result',
      labelNames: ['kind', 'result'],
      registers,
    }),
    pathRetimes: new Counter({
      name: 'ronnage_path_retimes_total',
      help: 'Running paths re-timed by a walk/run switch (path with retimed: true)',
      registers,
    }),
    runLockouts: new Counter({
      name: 'ronnage_run_lockouts_total',
      help: 'Combat lockouts of running that started',
      registers,
    }),
    passwordResetRequests: new Counter({
      name: 'ronnage_auth_password_reset_requests_total',
      help: 'Password reset requests (POST /api/auth/password-reset/request) by result',
      labelNames: ['result'],
      registers,
    }),
    passwordResets: new Counter({
      name: 'ronnage_auth_password_resets_total',
      help: 'Password reset confirmations (POST /api/auth/password-reset/confirm) by result',
      labelNames: ['result'],
      registers,
    }),
    bugReports: new Counter({
      name: 'ronnage_bug_reports_total',
      help: 'In-game bug reports (POST /api/bug-report) by result',
      labelNames: ['result'],
      registers,
    }),
    housekeepingDeleted: new Counter({
      name: 'ronnage_housekeeping_deleted_total',
      help: 'Rows deleted by the housekeeping job by kind',
      labelNames: ['kind'],
      registers,
    }),
    housekeepingRuns: new Counter({
      name: 'ronnage_housekeeping_runs_total',
      help: 'Housekeeping job runs by result',
      labelNames: ['result'],
      registers,
    }),
    steerStarted: new Counter({
      name: 'ronnage_steer_started_total',
      help: 'Keyboard steering intents that started (M4.6)',
      registers,
    }),
    steerEnded: new Counter({
      name: 'ronnage_steer_ended_total',
      help: 'Keyboard steering intents that ended by reason (M4.6)',
      labelNames: ['reason'],
      registers,
    }),
    steerAcks: new Counter({
      name: 'ronnage_steer_acks_total',
      help: 'steer_ack messages sent to owners (M4.6)',
      registers,
    }),
    chatMessages: new Counter({
      name: 'ronnage_chat_messages_total',
      help: 'Delivered chat messages by channel',
      labelNames: ['channel'],
      registers,
    }),
    chatRejected: new Counter({
      name: 'ronnage_chat_rejected_total',
      help: 'Refused chat messages by reason',
      labelNames: ['reason'],
      registers,
    }),
    chatAnnouncements: new Counter({
      name: 'ronnage_chat_announcements_total',
      help: 'GM announcements sent to a zone',
      registers,
    }),
    gmCommands: new Counter({
      name: 'ronnage_gm_commands_total',
      help: 'GM commands by command and result',
      labelNames: ['cmd', 'result'],
      registers,
    }),
    blockChanges: new Counter({
      name: 'ronnage_block_changes_total',
      help: 'Block list changes by action and result',
      labelNames: ['action', 'result'],
      registers,
    }),
    playerReports: new Counter({
      name: 'ronnage_player_reports_total',
      help: 'Player reports by result',
      labelNames: ['result'],
      registers,
    }),
    moderationKicks: new Counter({
      name: 'ronnage_moderation_kicks_total',
      help: 'Connections closed by moderation by reason (kick, ban)',
      labelNames: ['reason'],
      registers,
    }),
    moderationPolls: new Counter({
      name: 'ronnage_moderation_polls_total',
      help: 'Moderation status polls of the zone room by result',
      labelNames: ['result'],
      registers,
    }),
    sitRequests: new Counter({
      name: 'ronnage_sit_requests_total',
      help: 'sit intents by result (ok, invalid, dead, in_combat) (M4.8)',
      labelNames: ['result'],
      registers,
    }),
    standUps: new Counter({
      name: 'ronnage_stand_ups_total',
      help: 'Seated characters that stood up by reason (command, action, attacked, died) (M4.8)',
      labelNames: ['reason'],
      registers,
    }),
    standFirstRefusals: new Counter({
      name: 'ronnage_stand_first_refusals_total',
      help: 'Movement intents refused while seated by intent (move, steer, attack, pickup, skill) (M4.9)',
      labelNames: ['intent'],
      registers,
    }),
    // --- P1.2 ---
    maintenanceState: new Gauge({
      name: 'ronnage_maintenance_state',
      help: 'Announced maintenance: 0 none, 1 scheduled, 2 closed (joins refused)',
      registers,
    }),
    maintenanceNotices: new Counter({
      name: 'ronnage_maintenance_notices_total',
      help: 'server_notice broadcasts by kind',
      labelNames: ['kind'],
      registers,
    }),
    maintenanceDrainDuration: new Histogram({
      name: 'ronnage_maintenance_drain_duration_ms',
      help: 'Wall time of a maintenance drain (despawn, final saves, close)',
      buckets: MAINTENANCE_DRAIN_BUCKETS_MS,
      registers,
    }),
    maintenancePolls: new Counter({
      name: 'ronnage_maintenance_polls_total',
      help: 'Maintenance window polls by result',
      labelNames: ['result'],
      registers,
    }),
    levelUpsByBand: new Counter({
      name: 'ronnage_level_ups_by_band_total',
      help: 'Level-ups by band of the level reached',
      labelNames: ['band'],
      registers,
    }),
    playerDeaths: new Counter({
      name: 'ronnage_player_deaths_total',
      help: 'Player deaths by cause (mob, other)',
      labelNames: ['cause'],
      registers,
    }),
    newcomerFunnel: new Counter({
      name: 'ronnage_newcomer_funnel_total',
      help: 'Newcomer funnel steps reached (account, verification, character, first kill, levels)',
      labelNames: ['step'],
      registers,
    }),
    sessionDuration: new Histogram({
      name: 'ronnage_session_duration_seconds',
      help: 'Play session length from spawn to leave',
      buckets: SESSION_BUCKETS_S,
      registers,
    }),
    playersByArea: new Gauge({
      name: 'ronnage_players_by_area',
      help: 'Live players per zone area (sampled)',
      labelNames: ['zone', 'area'],
      registers,
    }),
    telemetryHeatSamples: new Counter({
      name: 'ronnage_telemetry_heat_samples_total',
      help: 'Player position samples added to the heat map',
      registers,
    }),
    telemetryHeatFlushes: new Counter({
      name: 'ronnage_telemetry_heat_flushes_total',
      help: 'Heat map flushes to the database by result',
      labelNames: ['result'],
      registers,
    }),
    // --- M5 ---
    lootDropped: new Counter({
      name: 'ronnage_loot_dropped_total',
      help: 'Ground drops by kind (item, currency) and rarity',
      labelNames: ['kind', 'rarity'],
      registers,
    }),
    lootRemoved: new Counter({
      name: 'ronnage_loot_removed_total',
      help: 'Ground drops removed by reason (picked_up, despawned, evicted)',
      labelNames: ['reason'],
      registers,
    }),
    lootRejected: new Counter({
      name: 'ronnage_loot_rejected_total',
      help: 'Refused loot pickups by reason',
      labelNames: ['reason'],
      registers,
    }),
    lootOnGround: new Gauge({
      name: 'ronnage_loot_on_ground',
      help: 'Ground drops lying in a zone',
      labelNames: ['zone'],
      registers,
    }),
    // --- M4.10 ---
    lootPickups: new Counter({
      name: 'ronnage_loot_pickups_total',
      help: 'Committed loot pickups by mode (auto, manual)',
      labelNames: ['mode'],
      registers,
    }),
    inventoryTx: new Counter({
      name: 'ronnage_inventory_tx_total',
      help: 'InventoryService transactions by ledger reason and result',
      labelNames: ['reason', 'result'],
      registers,
    }),
    inventoryTxDuration: new Histogram({
      name: 'ronnage_inventory_tx_duration_ms',
      help: 'Duration of one InventoryService transaction in milliseconds',
      labelNames: ['reason'],
      buckets: INVENTORY_TX_BUCKETS_MS,
      registers,
    }),
    inventoryRejected: new Counter({
      name: 'ronnage_inventory_rejected_total',
      help: 'Refused inventory actions by action and reason',
      labelNames: ['action', 'reason'],
      registers,
    }),
    currencyFlow: new Counter({
      name: 'ronnage_currency_flow_total',
      help: 'Currency moved into (in) or out of (out) characters by ledger reason',
      labelNames: ['direction', 'reason'],
      registers,
    }),
    rareSpawns: new Counter({
      name: 'ronnage_rare_spawns_total',
      help: 'Named rare mobs spawned',
      registers,
    }),
    skillUses: new Counter({
      name: 'ronnage_skill_uses_total',
      help: 'Player skill_use intents by skill and result (ok or reject reason) (M7)',
      labelNames: ['skill', 'result'],
      registers,
    }),
    mobSkillUses: new Counter({
      name: 'ronnage_mob_skill_uses_total',
      help: 'Skills executed by mobs by skill (M7)',
      labelNames: ['skill'],
      registers,
    }),
    skillCasts: new Counter({
      name: 'ronnage_skill_casts_total',
      help: 'Ended casts by result (completed, interrupted) (M7)',
      labelNames: ['result'],
      registers,
    }),
    castInterrupts: new Counter({
      name: 'ronnage_cast_interrupts_total',
      help: 'Interrupted casts by reason (M7)',
      labelNames: ['reason'],
      registers,
    }),
    effectsApplied: new Counter({
      name: 'ronnage_effects_applied_total',
      help: 'Effects applied or refreshed by kind (buff, debuff, dot, hot) (M7)',
      labelNames: ['kind'],
      registers,
    }),
    hotbarSets: new Counter({
      name: 'ronnage_hotbar_sets_total',
      help: 'hotbar_set requests by result (ok or reject reason) (M7)',
      labelNames: ['result'],
      registers,
    }),
    eventsStarted: new Counter({
      name: 'ronnage_events_started_total',
      help: 'Town invasions started by event and source (M5.1)',
      labelNames: ['event', 'source'],
      registers,
    }),
    eventsEnded: new Counter({
      name: 'ronnage_events_ended_total',
      help: 'Town invasions ended by event and outcome (M5.1)',
      labelNames: ['event', 'outcome'],
      registers,
    }),
    eventRewards: new Counter({
      name: 'ronnage_event_rewards_total',
      help: 'Invasion rewards by result (M5.1)',
      labelNames: ['result'],
      registers,
    }),
    eventMobsAlive: new Gauge({
      name: 'ronnage_event_mobs_alive',
      help: 'Living invasion mobs in a zone (M5.1)',
      labelNames: ['zone'],
      registers,
    }),
    xpBoostFactor: new Gauge({
      name: 'ronnage_xp_boost_factor',
      help: 'Effective XP factor of a zone, 1 = no boost (M5.1)',
      labelNames: ['zone'],
      registers,
    }),
    eventChainSteps: new Counter({
      name: 'ronnage_event_chain_steps_total',
      help: 'Steps of event chains that ended by chain, step and outcome (R2.3)',
      labelNames: ['chain', 'step', 'outcome'],
      registers: [registry],
    }),
    eventChainSaves: new Counter({
      name: 'ronnage_event_chain_saves_total',
      help: 'Writes of the state of event chains by result (R2.3)',
      labelNames: ['result'],
      registers: [registry],
    }),
    eventAftermath: new Gauge({
      name: 'ronnage_event_aftermath',
      help: '1 while the aftermath of an event chain lasts (R2.3)',
      labelNames: ['chain', 'aftermath'],
      registers: [registry],
    }),
    eventRequests: new Counter({
      name: 'ronnage_event_requests_total',
      help: 'events CLI requests applied by the server by action and result (M5.1)',
      labelNames: ['action', 'result'],
      registers,
    }),
    world: createWorldMetrics(registers), // M6.2
    npc: createNpcMetrics(registers), // M6
    chest: createChestMetrics(registers), // M6.5
    quests: createQuestMetrics(registers), // M6.1
    companions: createCompanionMetrics(registers), // D2
    encounters: createEncounterMetrics(registers), // R2.4
    comfort: createComfortMetrics(registers), // M4.15
    bots: createBotMetrics(registers), // M4.19
    connections: createConnectionMetrics(registers),
    ...createGuestMetrics(registers), // G1
    party: createPartyMetrics(registers), // D1
  };
}
