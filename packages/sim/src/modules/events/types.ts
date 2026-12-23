/**
 * Contract of the `events` module (M5.1, ADR 0033, docs/milestones/M5.1.md §5–§6, Czech module doc
 * docs/modules/events.md). FROZEN for the build phase: writer W1 implements the bodies, the server
 * adapter (rooms/zone-events.ts, W2) sends these commands and listens to the events.
 */
import type { EntityId, SimContext } from '../../core';

/**
 * Mirrors of the protocol vocabulary (`EVENT_PHASES`, `EVENT_OUTCOMES`, `XP_BOOST_SOURCES` of
 * @ronnage/protocol; the sim does not depend on the protocol package). The server adapter has a
 * compile-time guard that both stay equal (rooms/zone-events.ts).
 */
export const EVENT_PHASES = ['announced', 'running', 'success', 'failure', 'ended'] as const;
export type EventPhase = (typeof EVENT_PHASES)[number];
export const EVENT_OUTCOMES = ['success', 'failure', 'stopped', 'aborted'] as const;
export type EventOutcome = (typeof EVENT_OUTCOMES)[number];
export const XP_BOOST_SOURCES = ['schedule', 'manual'] as const;
export type XpBoostSource = (typeof XP_BOOST_SOURCES)[number];

/** Command types (all SYSTEM commands: `actor` must be null, else `forbidden`). */
export const EVENTS_COMMANDS = {
  /** Announce and run an invasion of `content.events.invasions` (`announce_s` countdown first). */
  start: 'events.start',
  /** End the current invasion now: no rewards, living event mobs vanish (`spawn.removeMob`). */
  stop: 'events.stop',
  /** Set the effective XP factor (the server decides schedule vs manual; the sim only applies it). */
  setXpBoost: 'events.set_xp_boost',
} as const;

export interface EventStartPayload {
  /** `event.<name>` of `content.events.invasions`. */
  eventId: string;
}

/** Why a run is stopped: `gm`/`cli` → outcome `stopped`; `maintenance`/`shutdown` → `aborted`. */
export const EVENT_STOP_REASONS = ['gm', 'cli', 'maintenance', 'shutdown'] as const;
export type EventStopReason = (typeof EVENT_STOP_REASONS)[number];

export interface EventStopPayload {
  reason: EventStopReason;
}

export interface EventSetXpBoostPayload {
  /** ≥ 1; clamped with `clampXpFactor(factor, events.xp_boost.max_factor)` (no events part → 1). */
  factor: number;
  /** null = no boost (factor 1). */
  source: XpBoostSource | null;
}

/** `CommandResult.reason` codes (the server maps them to `gm_result` / `event_request.result`). */
export const EVENTS_ERRORS = {
  forbidden: 'forbidden',
  invalid_payload: 'invalid_payload',
  /** No `events` part in the content. */
  events_disabled: 'events_disabled',
  /** No invasion with that id. */
  unknown_event: 'unknown_event',
  /** An invasion is announced, running or showing its result (`success`/`failure` phase). */
  event_running: 'event_running',
  /** `stop` while no run exists. */
  no_event: 'no_event',
  /** `set_xp_boost` factor above `events.xp_boost.max_factor`. */
  invalid_factor: 'invalid_factor',
} as const;
export type EventsError = (typeof EVENTS_ERRORS)[keyof typeof EVENTS_ERRORS];

/** Read-only view of the current run (`eventRunOf`); null when no run exists. */
export interface EventRunView {
  /** Per-simulation counter from 1 (the server maps it to the DB `event_run.id`). */
  runId: number;
  eventId: string;
  nameKey: string;
  /** Never `ended` (an ended run is gone; see `events.ended`). */
  phase: Exclude<EventPhase, 'ended'>;
  /** 1-based number of the wave that spawned last (0 while announced). */
  wave: number;
  waves: number;
  /** Living event mobs (wave mobs still queued because of `max_alive` are not counted). */
  mobsLeft: number;
  /** `clock.nowMs` of the next deadline: announced → first wave, running → time limit, success/failure → end of the result display. */
  deadlineMs: number;
  /** Set in `success` / `failure`. */
  outcome: EventOutcome | null;
}

/** Own contribution in the current run (`contributionOf`). */
export interface ContributionView {
  characterId: string;
  /** Damage to event mobs, healing and (M4.16) first hits and support of fighting players (floored). */
  points: number;
  /** points / all points of the run (0 when nobody has points). */
  share: number;
  /**
   * points ≥ min(reward.threshold_cap, max(1, total × reward.min_share)); while the run goes on with a
   * cap only from the cap up (safe whatever the others do).
   */
  eligible: boolean;
}

/** One planned reward (computed once, at success; M4.16: by the level of the character). */
export interface EventRewardPlan {
  runId: number;
  eventId: string;
  characterId: string;
  xp: number;
  sp: number;
  currency: number;
  /** 0 or 1 stack from the item roll. */
  items: Array<{ itemId: string; qty: number }>;
}

/** Effective XP boost (`xpBoostOf`). */
export interface XpBoostView {
  factor: number;
  source: XpBoostSource | null;
}

/**
 * Attempts of one reward's inventory transaction (`db_error` / `conflict` retries) before the
 * reward is delivered without currency and items (`inventoryFailed`). Technical, not balance.
 */
export const REWARD_MAX_ATTEMPTS = 3;

/**
 * Longest wait before a failed reward transaction is retried when the character's inventory view
 * did not change (M5.1 §6.1.6 step 7). A retry never happens in the step that reported the
 * failure and never while a mutation of the character is pending; it comes as soon as the view's
 * revision changed (the server's `inventory.reload` after a `conflict` landed, or another commit),
 * else after this wait (a `db_error` reloads nothing; a stale view after a lost answer is then
 * caught by the `conflict` of the retry, whose reload opens the next one). Technical, not balance.
 */
export const REWARD_RETRY_WAIT_MS = 2000;

/**
 * Safety wait of a retry after a `conflict` (M5.1 §6.1.6 step 7). A conflict always makes the
 * server reload the view, so the retry waits for the reloaded revision (however slow the load is)
 * and only falls back to this wait when no reload ever lands. Technical, not balance.
 */
export const REWARD_CONFLICT_WAIT_MS = 30_000;

/** Per-run seed of the module's own random stream without a host key (tests, sim-runner). */
export function eventSeed(seed: number, runId: number, salt: number): number {
  return ((seed >>> 0) ^ Math.imul(runId, 0x9e3779b1) ^ Math.imul(salt, 0x85ebca6b)) >>> 0;
}
/** `eventSeed` salt of the wave spawn points. */
export const SPAWN_SALT = 0x5a17;
/** `eventSeed` salt of the reward item rolls. */
export const REWARD_SALT = 0x7e3d;
/** Keyed seed stream id of the wave spawn points (`SimContext.keyedSeeds`). */
export const EVENT_SPAWN_SEED_STREAM = 'event_spawn';
/** Keyed seed stream id of the reward item rolls (`SimContext.keyedSeeds`). */
export const EVENT_REWARD_SEED_STREAM = 'event_reward';

/**
 * Seed of one of the run's own streams: the host's keyed seeds when injected (the server, so wave
 * spawn points a client sees cannot be used to recover the logged 31-bit sim seed and predict the
 * reward rolls; `keyedSeeds.seed(stream, runId, salt)`), else `eventSeed` of the sim seed (tests,
 * sim-runner: digests unchanged). Mirrors `loot`'s `lootRollSeed`.
 */
export function eventStreamSeed(
  ctx: Pick<SimContext, 'rng' | 'keyedSeeds'>,
  stream: typeof EVENT_SPAWN_SEED_STREAM | typeof EVENT_REWARD_SEED_STREAM,
  runId: number,
  salt: number,
): number {
  return ctx.keyedSeeds
    ? ctx.keyedSeeds.seed(stream, runId, salt) >>> 0
    : eventSeed(ctx.rng.seed, runId, salt);
}

/** Entities with this component are invasion mobs (`isEventMob`). */
export interface EventMobInfo {
  runId: number;
  /** 1-based wave number. */
  wave: number;
}

export type { EntityId };
