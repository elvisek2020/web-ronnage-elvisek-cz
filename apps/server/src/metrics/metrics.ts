import { collectDefaultMetrics, Counter, Gauge, Histogram, Registry } from '@prometheus-io/client';

/** Prometheus metrics of one server process (own registry, so tests can create many). */
export interface ServerMetrics {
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
   * bug_report (P1)
   */
  readonly httpRateLimited: Counter<'route'>;
  /**
   * result: ok | invalid_request | class_unknown | appearance_invalid (M4.3) | invalid | reserved |
   * taken | limit | rate_limited | email_not_verified (M4.1) | error (only authenticated requests
   * are counted)
   */
  readonly charactersCreated: Counter<'result'>;
  /**
   * result: ok | outdated | invalid | unauthorized | email_not_verified (M4.1) |
   * character_not_found | duplicate | error
   */
  readonly zoneJoins: Counter<'result'>;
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
   * Movement intents by outcome; result: ok | partial | invalid | out_of_bounds | blocked |
   * too_far | detour | unreachable | busy | immobile (one per `move_to` command outcome). M4.2
   * (ADR 0012): `partial` = a path cut to `max_path_length_m` (not counted as `ok`), `too_far` =
   * straight line only, `detour` = path longer than the search limit.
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
   * POST /api/auth/verify-email; result: verified | already_verified | invalid | expired |
   * invalid_request | rate_limited | error
   */
  readonly emailVerifications: Counter<'result'>;
  /**
   * Verification e-mail requests (resend endpoint, registration, login/refresh auto-send); trigger:
   * register | login | refresh | resend, result: sent | already_verified | not_required | cooldown |
   * daily_limit | error. Login and refresh only count when they try to send.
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
  /** Rows deleted by the housekeeping job; kind: bug_report | password_reset_token | player_report */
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
const PATH_NODE_BUCKETS = [
  10, 50, 100, 250, 500, 1000, 2500, 5000, 10000, 25000, 50000, 100000, 160000,
];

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
    ccu: new Gauge({ name: 'ronnage_ccu', help: 'Concurrently connected clients', registers }),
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
    zoneJoins: new Counter({
      name: 'ronnage_zone_joins_total',
      help: 'Zone room join attempts by result',
      labelNames: ['result'],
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
  };
}
