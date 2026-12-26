/**
 * M5.1 events lite (ADR 0033, docs/milestones/M5.1.md §4, §6): contracts shared by the repository
 * (persistence/events.ts, persistence/memory-events.ts), the zone room adapter
 * (rooms/zone-events.ts), the GM commands (rooms/zone-social.ts) and the operator CLI
 * (cli/events*.ts). FINAL for the build phase.
 */
import type { EventKind, EventOutcome } from '@ronnage/protocol';

/** One row of `event_run` (an invasion, a step of a chain or a MANUAL XP boost; scheduled boosts are not stored). */
export interface EventRunRecord {
  readonly id: string;
  /** Content id (`event.ashen_raid`) or `xp_boost`. */
  readonly eventId: string;
  readonly kind: EventKind;
  readonly zoneId: string;
  readonly startedAt: Date;
  /** `schedule`, `gm:<character name>` or `cli[:<operator>]`. */
  readonly startedBy: string;
  /** xp_boost: the manual factor; null for invasions. */
  readonly xpFactor: number | null;
  /** xp_boost: automatic end (`manual_max_hours`); invasion: planned time limit (informational). */
  readonly endsAt: Date | null;
  readonly endedAt: Date | null;
  /** null while open, and for a boost that simply ran out (`endsAt` passed). */
  readonly outcome: EventOutcome | null;
  readonly endedBy: string | null;
  readonly wavesTotal: number | null;
  readonly wavesCleared: number | null;
  readonly contributors: number | null;
  readonly rewarded: number | null;
  /** R2.3: set exactly for the kind `chain`. */
  readonly step?: string;
}

/** R2.3: one row of `event_chain`: where a chain is. */
export interface EventChainRecord {
  readonly zoneId: string;
  readonly chainId: string;
  /** Announced or running step, null = it rests. */
  readonly step: string | null;
  readonly aftermath: { readonly id: string; readonly until: Date } | null;
  /** No start by itself before this; null while a step runs. */
  readonly nextAt: Date | null;
  readonly updatedAt: Date;
}

export interface StartEventRunInput {
  readonly eventId: string;
  readonly kind: EventKind;
  readonly zoneId: string;
  readonly startedBy: string;
  readonly xpFactor?: number | null;
  readonly endsAt?: Date | null;
  /** R2.3: required for the kind `chain`, whose `endsAt` must be the start (see the schema of `event_run`). */
  readonly step?: string;
}

export type StartEventRunResult =
  | { readonly ok: true; readonly run: EventRunRecord }
  /** Another run of the same zone and kind is open (partial unique index, 23505 mapped). */
  | { readonly ok: false; readonly error: 'already_open'; readonly run: EventRunRecord };

export interface EndEventRunInput {
  readonly outcome: EventOutcome | null;
  readonly endedBy: string | null;
  readonly wavesTotal?: number | null;
  readonly wavesCleared?: number | null;
  readonly contributors?: number | null;
  readonly rewarded?: number | null;
}

/** Actions of the CLI request queue (= `EVENT_REQUEST_ACTIONS` of the DB schema). */
export type EventRequestAction = 'start' | 'stop' | 'xp';

/**
 * Results the server writes into `event_request.result`: `ok`, one of the GM reject reasons of the
 * event commands (`EVENT_GM_REJECT_REASONS`: `unknown_event`, `event_running`, `no_event`,
 * `invalid_factor`, `events_disabled`, `server_closed`), `expired` (older than `EVENT_REQUEST_MAX_AGE_S` when the
 * server saw it) or `error` (the server failed to apply it).
 */
export type EventRequestResult =
  | 'ok'
  | 'unknown_event'
  | 'event_running'
  | 'no_event'
  | 'invalid_factor'
  | 'events_disabled'
  | 'server_closed'
  | 'expired'
  | 'error';

/** A request is answered `expired` instead of applied when the server first sees it later than this. */
export const EVENT_REQUEST_MAX_AGE_S = 120;

/** One row of `event_request`. */
export interface EventRequestRecord {
  readonly id: number;
  readonly action: EventRequestAction;
  readonly eventId: string | null;
  /** `xp`: the factor, null = off. */
  readonly xpFactor: number | null;
  readonly requestedBy: string;
  readonly requestedAt: Date;
  readonly handledAt: Date | null;
  readonly result: EventRequestResult | null;
}

export interface EnqueueEventRequestInput {
  readonly action: EventRequestAction;
  readonly eventId?: string | null;
  readonly xpFactor?: number | null;
  readonly requestedBy: string;
}

/**
 * Storage of event runs and CLI requests (§4.2). Drizzle: `createEventRepository(db)`; memory:
 * `createMemoryEventRepository()` with the same semantics (tests, room fixtures). Every method takes
 * `now`, so the repository needs no clock. Methods never throw for the documented outcomes;
 * database errors reject.
 */
export interface EventRepository {
  /** Open rows (ended_at null) of a zone, oldest first (at most one per kind). */
  openRuns(zoneId: string): Promise<EventRunRecord[]>;
  /** Inserts an open row (`started_at = now`); an open row of the same zone + kind → `already_open`. */
  startRun(input: StartEventRunInput, now: Date): Promise<StartEventRunResult>;
  /** Closes an open row (`ended_at = now` + the given fields); null when unknown or already closed. */
  endRun(id: string, input: EndEventRunInput, now: Date): Promise<EventRunRecord | null>;
  /** Newest first (by `started_at`, ties by id), `limit` clamped to 1..`EVENT_HISTORY_MAX_LIMIT`. */
  history(limit: number, zoneId?: string): Promise<EventRunRecord[]>;
  /** CLI: inserts a request (`requested_at = now`). */
  enqueueRequest(input: EnqueueEventRequestInput, now: Date): Promise<EventRequestRecord>;
  /** Server poll: unhandled requests, oldest (id) first, at most `limit`. */
  pendingRequests(limit: number): Promise<EventRequestRecord[]>;
  /** Server: sets `handled_at = now`, `result`; null when unknown or already handled (no change). */
  completeRequest(
    id: number,
    result: EventRequestResult,
    now: Date,
  ): Promise<EventRequestRecord | null>;
  /** CLI: one request (to wait for its result). */
  request(id: number): Promise<EventRequestRecord | null>;
  /** R2.3: the stored chains (of a zone), by zone and chain id. */
  chains(zoneId?: string): Promise<EventChainRecord[]>;
  /** R2.3: inserts or replaces the row of the chain (`updated_at = now`). */
  saveChain(input: Omit<EventChainRecord, 'updatedAt'>, now: Date): Promise<void>;
}

/** Upper bound of `history(limit)`. */
export const EVENT_HISTORY_MAX_LIMIT = 100;
/** Most requests one server poll applies. */
export const EVENT_REQUEST_POLL_BATCH = 20;
