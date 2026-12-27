/**
 * M5.1 zone room adapter for events (ADR 0033, docs/milestones/M5.1.md §7.1): town invasions and
 * the XP boost. `features/events/feature.ts` puts it behind the host of the room
 * (docs/modules/host.md): `subscribe()` after the room's own sim subscriptions, then `start()`,
 * `handleTickReport` / `afterStep` after every sim step, `sendJoinState` after every `self`,
 * `drain` on a maintenance drain or SIGTERM and `dispose` on disposal.
 *
 * The sim owns the rules (waves, contribution, rewards); this adapter only
 * - reads the calendar (the sim has none): the effective XP factor (manual override ?? scheduled
 *   window ?? 1) and scheduled invasion starts, sent as system commands;
 * - applies GM commands and CLI requests (`event_request`, polled every EVENTS_POLL_INTERVAL_S)
 *   and resolves them from the next tick report;
 * - projects sim events into messages (`event_state` to the zone, `event_progress` and
 *   `event_reward` to owners, `notice.event.*` system messages), `MobState.eventMob`, metrics
 *   and the run history (`event_run`).
 * Repository errors are logged, never fatal: events work without history.
 */
import {
  chainOf,
  eventNameKeyOf,
  invasionOf,
  type ContentBundle,
  type EventsContent,
} from '@ronnage/content-schema';
import {
  EVENT_LIMITS,
  EVENT_SYSTEM_KEYS,
  mobKey,
  XP_BOOST_EVENT_ID,
  XP_BOOST_NAME_KEY,
  type EVENT_OUTCOMES,
  type EVENT_PHASES,
  type EventOutcome,
  type EventStateMessage,
  type ServerMessages,
  type XP_BOOST_SOURCES,
  type XpBoostSource,
} from '@ronnage/protocol';
import { clampXpFactor } from '@ronnage/shared';
import {
  chainRunOf,
  contributionOf,
  EVENTS_COMMANDS,
  eventRunOf,
  xpBoostOf,
  type ChainRunView,
  type Command,
  type EntityId,
  type EventSetXpBoostPayload,
  type EventSlot,
  type EventStartPayload,
  type EventStopPayload,
  type EventStopReason,
  type SIM_EVENT_OUTCOMES,
  type SIM_EVENT_PHASES,
  type SIM_XP_BOOST_SOURCES,
  type SimEvents,
  type Simulation,
  type TickReport,
} from '@ronnage/sim';
import { dueInvasions, scheduledXpBoostAt } from '../events/schedule';
import {
  EVENT_REQUEST_MAX_AGE_S,
  EVENT_REQUEST_POLL_BATCH,
  type EventRepository,
  type EventRequestRecord,
  type EventRequestResult,
} from '../events/types';
import { type Logger, loggableError } from '../logger';
import type { ServerMetrics } from '../metrics';
import { CHAIN_START_LABELS, ZoneEventChains } from './zone-event-chains';
import type { ZoneState } from './zone-state';

// --- compile-time guard: the sim mirrors the protocol vocabulary (docs/milestones/M5.1.md §7.1) --

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const PHASES_MATCH: Same<typeof SIM_EVENT_PHASES, typeof EVENT_PHASES> = true;
const OUTCOMES_MATCH: Same<typeof SIM_EVENT_OUTCOMES, typeof EVENT_OUTCOMES> = true;
const SOURCES_MATCH: Same<typeof SIM_XP_BOOST_SOURCES, typeof XP_BOOST_SOURCES> = true;
void [PHASES_MATCH, OUTCOMES_MATCH, SOURCES_MATCH];

/** Sends typed server messages (a Colyseus client). */
export interface EventsClient {
  send<T extends keyof ServerMessages>(type: T, message: ServerMessages[T]): void;
}

/** A spawned, controlled (not lingering) character of the room. */
export interface EventsBinding {
  readonly entity: EntityId;
  readonly characterId: string;
  readonly client: EventsClient;
}

/** What the room provides (features/events/feature.ts). */
export interface ZoneEventsHost {
  /** Sends to every connected client of the room (not AOI-filtered). */
  broadcast<T extends keyof ServerMessages>(type: T, message: ServerMessages[T]): void;
  /**
   * Sends to the current (non-lingering) binding of a player entity; false when there is none
   * (lingering, replaced, gone).
   */
  sendToEntity<T extends keyof ServerMessages>(
    entity: EntityId,
    type: T,
    message: ServerMessages[T],
  ): boolean;
  /** Spawned, controlled characters (progress messages). */
  liveBindings(): Iterable<EventsBinding>;
  /** Queues a sim command for the next step. */
  enqueue(command: Command): void;
  /** Room clock interval (the poll); returns a handle with `clear()`. */
  setInterval(callback: () => void, ms: number): { clear(): void };
  /**
   * True while the zone refuses joins (a P1.2 maintenance drain runs or the window is closed) or
   * shuts down: no invasion starts then (`server_closed`).
   */
  isClosed(): boolean;
}

export interface ZoneEventsDeps {
  readonly zoneId: string;
  readonly content: ContentBundle;
  readonly sim: Simulation;
  readonly state: ZoneState;
  readonly metrics: ServerMetrics;
  readonly log: Logger;
  /** Null = no history, no CLI requests, no restored manual boost (room fixtures). */
  readonly repository: EventRepository | null;
  /**
   * EVENTS_POLL_INTERVAL_S; 0 = no poll: no schedule at all (no windows, no invasion starts) and no
   * CLI requests. GM commands and the expiry of a manual boost (checked after every step) work.
   */
  readonly pollIntervalS: number;
  /** EVENTS_SCHEDULE_ENABLED: scheduled XP windows and invasion starts. */
  readonly scheduleEnabled: boolean;
  /** Wall clock (epoch ms); the room passes `Date.now`, tests a fixed clock. */
  readonly now: () => number;
}

/** Reasons a start/stop/xp may be refused with (GM reject reasons + `error`). */
export type EventActionReason =
  | 'unknown_event'
  | 'event_running'
  | 'no_event'
  | 'invalid_factor'
  | 'events_disabled'
  | 'server_closed'
  | 'error';

export type EventActionOutcome =
  | { readonly ok: true; readonly nameKey?: string; readonly factor?: number }
  | {
      readonly ok: false;
      readonly reason: EventActionReason;
      readonly params?: Record<string, string | number>;
    };

/** Who started an invasion or a chain (metric `source`, DB `started_by`). */
export type EventStartSourceLabel = 'schedule' | 'gm' | 'cli';
/** R2.3: a step of a chain also begins by itself. */
type RunSourceLabel =
  EventStartSourceLabel | (typeof CHAIN_START_LABELS)[keyof typeof CHAIN_START_LABELS];

const KNOWN_REASONS: ReadonlySet<string> = new Set([
  'unknown_event',
  'event_running',
  'no_event',
  'invalid_factor',
  'events_disabled',
  'server_closed',
]);

function reasonOf(simReason: string): EventActionReason {
  return KNOWN_REASONS.has(simReason) ? (simReason as EventActionReason) : 'error';
}

const HOUR_MS = 3_600_000;
/** Most characters whose `event_reward` messages are kept because they had no connection at delivery. */
const UNSENT_REWARDS_MAX = 1000;

interface PendingCommand {
  readonly kind: 'start' | 'stop' | 'xp';
  readonly resolve: (outcome: EventActionOutcome) => void;
  readonly source?: EventStartSourceLabel;
  readonly by: string;
  readonly nameKey?: string;
  readonly factor?: number;
  /** The slot whose run it starts or ends. */
  readonly slot?: EventSlot;
}

/** Per sim run: what the adapter needs after the sim forgot it (ended) and for the DB row. */
interface RunTrack {
  readonly runId: number;
  readonly eventId: string;
  readonly slot: EventSlot;
  /** R2.3: the step of a chain this run is. */
  readonly step: string | undefined;
  readonly nameKey: string;
  readonly waves: number;
  /** R2.3: what a step asked for and had, as last seen (the history of a chain). */
  progress: { need: number; done: number } | null;
  /** R2.3: what of the state of a step the clients know. */
  sentStep: string;
  /** The DB row id once inserted (null: no repository, or the insert failed). */
  readonly dbId: Promise<string | null>;
  /** Label of whoever stopped it (`gm:<name>`, `cli…`, `maintenance`, `shutdown`). */
  stoppedBy: string | null;
  /** `mobsLeft` of the last broadcast (throttled re-broadcasts). */
  sentMobsLeft: number;
  sentMobsLeftAtMs: number;
}

/** Manual XP boost override (GM or CLI), persisted as an open `xp_boost` run. */
interface ManualBoost {
  readonly factor: number;
  /** Epoch ms of the automatic end (`manual_max_hours`); null = until off. */
  readonly endsAtMs: number | null;
  /** Open DB row (null: no repository or not stored). */
  dbId: Promise<string | null>;
}

interface EffectiveBoost {
  readonly factor: number;
  readonly source: XpBoostSource | null;
  readonly endsAtMs: number | null;
}

interface ProgressSent {
  readonly share: number;
  readonly eligible: boolean;
  readonly atMs: number;
}

/** Key of `progressSent`: a character may have a part in both slots at once. */
const progressKey = (slot: EventSlot, characterId: string): string => `${slot}:${characterId}`;

/** What of a running step goes out at once when it changes. */
/** P5: the deadline moves when the sea ends the step and its clock jumps. */
const stepKeyOf = ({ deadlineMs, done, wave, threat }: ChainRunView): string =>
  `${done}|${wave}|${threat?.count ?? 0}|${threat?.lostAtMs ?? ''}|${deadlineMs}`;

/** The last word about a step of a chain. */
const endedStateOf = ({
  eventId: id,
  nameKey,
  step,
}: Pick<RunTrack, 'eventId' | 'nameKey' | 'step'>): EventStateMessage => ({
  id,
  kind: 'chain',
  nameKey,
  phase: 'ended',
  ...(step !== undefined && { step }),
});

export class ZoneEvents {
  private readonly events: EventsContent | undefined;
  private readonly pending = new Map<Command, PendingCommand>();
  private readonly runs = new Map<number, RunTrack>();
  /** Starters of the runs announced in the current report (set from the start command outcomes): one tick may start both slots. */
  private readonly starters = new Map<EventSlot, { source: EventStartSourceLabel; by: string }>();
  /** Who stopped a run in the current report (its track may only appear in this report). */
  private stopper: string | null = null;
  private manual: ManualBoost | null = null;
  /** The factor/source last sent to the sim (null before the first one). */
  private applied: { factor: number; source: XpBoostSource | null } | null = null;
  /** End of the current effective boost (for `event_state.endsAt`). */
  private boostEndsAtMs: number | null = null;
  private progressSent = new Map<string, ProgressSent>();
  /**
   * `event_reward` of characters without a live connection at delivery (lingering after a combat
   * logout, waiting for a reconnection, between a leave and a rejoin, or delivered after the XP
   * waited in the sim and was forfeited): sent after their next `self` (sendJoinState). R2.3: more than one, a chain pays
   * step by step and a raid may end beside it.
   */
  private readonly unsentRewards = new Map<string, ServerMessages['event_reward'][]>();
  private lastPollMs: number;
  private polling = false;
  private interval: { clear(): void } | null = null;
  /** Serialises DB writes (start before end of the same run, boost rows in order). */
  private dbChain: Promise<unknown> = Promise.resolve();
  private disposed = false;
  /** R2.3: null without a chain for this zone. */
  private readonly chains: ZoneEventChains | null;

  constructor(
    private readonly deps: ZoneEventsDeps,
    private readonly host: ZoneEventsHost,
  ) {
    this.events = deps.content.events;
    const chains = (this.events?.chains ?? []).filter(({ zone }) => zone === deps.zoneId);
    this.chains =
      chains.length === 0
        ? null
        : new ZoneEventChains(
            { ...deps, chains },
            {
              broadcast: (type, message) => host.broadcast(type, message),
              enqueue: (command) => host.enqueue(command),
              isClosed: () => host.isClosed(),
              db: (task) => this.db(task),
              system: (i18nKey) => this.system(i18nKey, {}),
            },
          );
    this.lastPollMs = deps.now();
    deps.metrics.xpBoostFactor.set({ zone: deps.zoneId }, 1);
    deps.metrics.eventMobsAlive.set({ zone: deps.zoneId }, 0);
  }

  /** The schedule counts only with a poll that evaluates it (EVENTS_POLL_INTERVAL_S > 0). */
  private get scheduleActive(): boolean {
    return this.deps.scheduleEnabled && this.deps.pollIntervalS > 0;
  }

  /** Marks invasion mobs in the Schema state in the tick they are created (after the room's handlers). */
  subscribe(): void {
    this.deps.sim.bus.on('events.mob_spawned', (event) => {
      try {
        const mob = this.deps.state.mobs.get(mobKey(event.entity));
        if (mob) mob.eventMob = true;
      } catch (err) {
        this.deps.log.error({ err: loggableError(err) }, 'events: marking an event mob failed');
      }
    });
    this.chains?.hold();
  }

  /**
   * After `subscribe`: closes invasion runs a previous process left open (`aborted`), restores an
   * unexpired manual boost, applies the effective factor and starts the poll.
   */
  async start(): Promise<void> {
    const { repository, zoneId, log } = this.deps;
    const nowMs = this.deps.now();
    this.lastPollMs = nowMs;
    if (repository !== null) {
      try {
        for (const run of await repository.openRuns(zoneId)) {
          if (run.kind !== 'xp_boost') {
            await repository.endRun(
              run.id,
              { outcome: 'aborted', endedBy: 'server_restart' },
              new Date(nowMs),
            );
            log.info({ run: run.id, event: run.eventId }, `events: open ${run.kind} run aborted`);
          } else if (run.endsAt === null || run.endsAt.getTime() > nowMs) {
            this.manual = {
              factor: run.xpFactor ?? 1,
              endsAtMs: run.endsAt?.getTime() ?? null,
              dbId: Promise.resolve(run.id),
            };
            log.info({ run: run.id, factor: run.xpFactor }, 'events: manual xp boost restored');
          } else {
            await repository.endRun(run.id, { outcome: null, endedBy: 'expired' }, new Date(nowMs));
          }
        }
      } catch (err) {
        log.error({ err: loggableError(err) }, 'events: reading open runs failed');
      }
    }
    if (this.disposed) return;
    this.applyEffectiveBoost(nowMs, false);
    if (this.chains) await this.chains.restore();
    if (this.disposed) return;
    if (this.deps.pollIntervalS > 0) {
      this.interval = this.host.setInterval(() => void this.poll(), this.deps.pollIntervalS * 1000);
    }
  }

  /**
   * One poll (never overlapping): effective XP factor, scheduled invasion starts, CLI requests.
   * Resolves when every request of this round was answered.
   */
  async poll(): Promise<void> {
    if (this.polling || this.disposed) return;
    this.polling = true;
    try {
      const nowMs = this.deps.now();
      this.applyEffectiveBoost(nowMs, false);
      const from = this.lastPollMs;
      this.lastPollMs = nowMs;
      if (this.scheduleActive) {
        for (const due of dueInvasions(this.events, from, nowMs)) {
          if (invasionOf(this.events, due.eventId)?.zone !== this.deps.zoneId) continue;
          void this.startInvasion(due.eventId, 'schedule', 'schedule').then((outcome) => {
            if (!outcome.ok) {
              this.deps.log.info(
                { event: due.eventId, reason: outcome.reason },
                'events: scheduled invasion skipped',
              );
            }
          });
        }
      }
      if (this.chains) await this.chains.poll();
      await this.handleRequests(nowMs);
    } catch (err) {
      this.deps.log.error({ err: loggableError(err) }, 'events: poll failed');
    } finally {
      this.polling = false;
    }
  }

  private async handleRequests(nowMs: number): Promise<void> {
    const { repository, metrics, log } = this.deps;
    if (repository === null) return;
    let requests: EventRequestRecord[];
    try {
      requests = await repository.pendingRequests(EVENT_REQUEST_POLL_BATCH);
    } catch (err) {
      log.error({ err: loggableError(err) }, 'events: reading requests failed');
      return;
    }
    for (const request of requests) {
      if (this.disposed) return;
      let result: EventRequestResult;
      if (nowMs - request.requestedAt.getTime() > EVENT_REQUEST_MAX_AGE_S * 1000) {
        result = 'expired';
      } else {
        const outcome = await this.applyRequest(request);
        result = outcome.ok ? 'ok' : outcome.reason;
      }
      try {
        await repository.completeRequest(request.id, result, new Date(this.deps.now()));
      } catch (err) {
        log.error({ err: loggableError(err), request: request.id }, 'events: answering failed');
      }
      metrics.eventRequests.inc({ action: request.action, result });
      log.info(
        { request: request.id, action: request.action, by: request.requestedBy, result },
        'events: cli request handled',
      );
    }
  }

  private applyRequest(request: EventRequestRecord): Promise<EventActionOutcome> {
    switch (request.action) {
      case 'start':
        return this.startInvasion(request.eventId ?? '', 'cli', request.requestedBy);
      case 'stop':
        return this.stopInvasion('cli', request.requestedBy, request.eventId ?? undefined);
      case 'xp':
        return this.setManualXp(request.xpFactor, request.requestedBy);
    }
  }

  // --- actions (GM, CLI, schedule) -------------------------------------------------------------

  /** Synchronous checks shared by GM commands (audited before the action) and the actions. */
  precheck(
    action:
      | { kind: 'start'; eventId: string }
      | { kind: 'stop'; eventId?: string | undefined }
      | { kind: 'xp'; factor: number | null },
  ): EventActionOutcome {
    const events = this.events;
    if (events === undefined) return { ok: false, reason: 'events_disabled' };
    switch (action.kind) {
      case 'start': {
        const { world } = this.deps.sim;
        const chain = chainOf(events, action.eventId);
        const event = chain ?? invasionOf(events, action.eventId);
        if (event === undefined || event.zone !== this.deps.zoneId) {
          return { ok: false, reason: 'unknown_event', params: { name: action.eventId } };
        }
        if (this.host.isClosed()) return { ok: false, reason: 'server_closed' };
        const running = chain ? chainRunOf(world) : eventRunOf(world);
        if (running !== null) return { ok: false, reason: 'event_running' };
        return { ok: true, nameKey: event.name_key };
      }
      case 'stop': {
        const target = this.stopTarget(action.eventId);
        return target === null
          ? { ok: false, reason: 'no_event' }
          : { ok: true, nameKey: target.nameKey };
      }
      case 'xp': {
        const max = events.xp_boost.max_factor;
        if (action.factor !== null && action.factor > max) {
          return { ok: false, reason: 'invalid_factor', params: { max } };
        }
        return action.factor === null
          ? { ok: true }
          : { ok: true, factor: clampXpFactor(action.factor, max) };
      }
    }
  }

  /**
   * What a stop by the staff ends (the same rule as `events.stop` of the simulation): the run with that id, without one the
   * invasion or else the chain. A chain may also be named between its steps or for its aftermath.
   */
  private stopTarget(eventId?: string): { slot: EventSlot; nameKey: string } | null {
    const { world } = this.deps.sim;
    const invasion = eventRunOf(world);
    if (invasion && (eventId ?? invasion.eventId) === invasion.eventId) {
      return { slot: 'invasion', nameKey: invasion.nameKey };
    }
    const chain = chainRunOf(world);
    if (chain && (eventId ?? chain.eventId) === chain.eventId) {
      return { slot: 'chain', nameKey: chain.nameKey };
    }
    const named = eventId === undefined ? undefined : chainOf(this.events, eventId);
    return named && this.chains?.has(named.id) ? { slot: 'chain', nameKey: named.name_key } : null;
  }

  /** Starts an invasion or a chain (R2.3) of this zone (its announcement countdown first). */
  startInvasion(
    eventId: string,
    source: EventStartSourceLabel,
    by: string,
  ): Promise<EventActionOutcome> {
    const check = this.precheck({ kind: 'start', eventId });
    // `event_running` is decided by the sim (the run may end in the same tick).
    if (!check.ok && check.reason !== 'event_running') return Promise.resolve(check);
    const nameKey = eventNameKeyOf(this.events, eventId);
    const slot: EventSlot = chainOf(this.events, eventId) ? 'chain' : 'invasion';
    return this.command<EventStartPayload>(
      EVENTS_COMMANDS.start,
      { eventId },
      { kind: 'start', source, by, slot, ...(nameKey !== undefined ? { nameKey } : {}) },
    );
  }

  /**
   * Stops the current invasion or, R2.3, a chain (no rewards): `gm`/`cli` → `stopped`, else `aborted`. Without `eventId` the
   * invasion goes first; a closing zone ends everything.
   */
  stopInvasion(reason: EventStopReason, by: string, eventId?: string): Promise<EventActionOutcome> {
    if (this.events === undefined) return Promise.resolve({ ok: false, reason: 'events_disabled' });
    const target = this.stopTarget(eventId);
    return this.command<EventStopPayload>(
      EVENTS_COMMANDS.stop,
      { reason, ...(eventId !== undefined && { eventId }) },
      { kind: 'stop', by, ...(target && { slot: target.slot, nameKey: target.nameKey }) },
    );
  }

  /**
   * Manual XP boost override (`null` = off, back to the schedule): ends the open boost row, stores
   * a new one (`manual_max_hours`), applies the effective factor.
   */
  setManualXp(factor: number | null, by: string): Promise<EventActionOutcome> {
    const check = this.precheck({ kind: 'xp', factor });
    if (!check.ok) return Promise.resolve(check);
    const events = this.events as EventsContent;
    const nowMs = this.deps.now();
    const previous = this.manual;
    const value = factor === null ? null : clampXpFactor(factor, events.xp_boost.max_factor);
    const endsAtMs = nowMs + events.xp_boost.manual_max_hours * HOUR_MS;
    this.manual =
      value === null
        ? null
        : { factor: value, endsAtMs, dbId: Promise.resolve<string | null>(null) };
    const manual = this.manual;
    const { repository, zoneId, log } = this.deps;
    if (repository !== null) {
      const stored = this.db(async () => {
        const previousId = previous ? await previous.dbId : null;
        if (previousId !== null) {
          await repository.endRun(previousId, { outcome: 'stopped', endedBy: by }, new Date(nowMs));
        }
        if (value === null) return null;
        const result = await repository.startRun(
          {
            eventId: XP_BOOST_EVENT_ID,
            kind: 'xp_boost',
            zoneId,
            startedBy: by,
            xpFactor: value,
            endsAt: new Date(endsAtMs),
          },
          new Date(nowMs),
        );
        if (!result.ok) {
          log.warn({ run: result.run.id }, 'events: an xp boost row was still open; closing it');
          await repository.endRun(
            result.run.id,
            { outcome: 'stopped', endedBy: by },
            new Date(nowMs),
          );
          const retry = await repository.startRun(
            {
              eventId: XP_BOOST_EVENT_ID,
              kind: 'xp_boost',
              zoneId,
              startedBy: by,
              xpFactor: value,
              endsAt: new Date(endsAtMs),
            },
            new Date(nowMs),
          );
          return retry.ok ? retry.run.id : null;
        }
        return result.run.id;
      });
      if (manual !== null) manual.dbId = stored.then((id) => id ?? null);
    }
    const effective = this.applyEffectiveBoost(nowMs, true);
    log.info({ factor: value, by }, 'events: manual xp boost changed');
    return this.command<EventSetXpBoostPayload>(
      EVENTS_COMMANDS.setXpBoost,
      { factor: effective.factor, source: effective.source },
      { kind: 'xp', by, ...(value !== null ? { factor: value } : {}) },
    );
  }

  /**
   * The effective boost at `nowMs`: manual (unexpired) ?? scheduled window ?? 1. An expired manual
   * boost is closed. Enqueues `events.set_xp_boost` when it changed (or never when `skipEnqueue`:
   * the caller enqueues and awaits its own command).
   */
  private applyEffectiveBoost(nowMs: number, skipEnqueue: boolean): EffectiveBoost {
    const events = this.events;
    if (events === undefined) return { factor: 1, source: null, endsAtMs: null };
    const max = events.xp_boost.max_factor;
    const manual = this.manual;
    if (manual !== null && manual.endsAtMs !== null && manual.endsAtMs <= nowMs) {
      this.manual = null;
      const repository = this.deps.repository;
      if (repository !== null) {
        void this.db(async () => {
          const id = await manual.dbId;
          if (id !== null) {
            await repository.endRun(id, { outcome: null, endedBy: 'expired' }, new Date(nowMs));
          }
        });
      }
      this.deps.log.info({ factor: manual.factor }, 'events: manual xp boost expired');
    }
    let effective: EffectiveBoost = { factor: 1, source: null, endsAtMs: null };
    if (this.manual !== null) {
      const factor = clampXpFactor(this.manual.factor, max);
      effective = { factor, source: factor > 1 ? 'manual' : null, endsAtMs: this.manual.endsAtMs };
    } else if (this.scheduleActive) {
      const scheduled = scheduledXpBoostAt(events, nowMs);
      if (scheduled !== null) {
        const factor = clampXpFactor(scheduled.factor, max);
        effective = {
          factor,
          source: factor > 1 ? 'schedule' : null,
          endsAtMs: scheduled.endsAtMs,
        };
      }
    }
    this.boostEndsAtMs = effective.factor > 1 ? effective.endsAtMs : null;
    const changed =
      this.applied === null ||
      this.applied.factor !== effective.factor ||
      this.applied.source !== effective.source;
    if (changed) {
      this.applied = { factor: effective.factor, source: effective.source };
      if (!skipEnqueue) {
        this.host.enqueue({
          type: EVENTS_COMMANDS.setXpBoost,
          actor: null,
          payload: { factor: effective.factor, source: effective.source },
        } satisfies Command<EventSetXpBoostPayload>);
      }
    }
    return effective;
  }

  private command<P>(
    type: string,
    payload: P,
    pending: Omit<PendingCommand, 'resolve'>,
  ): Promise<EventActionOutcome> {
    if (this.disposed) return Promise.resolve({ ok: false, reason: 'error' });
    const command: Command<P> = { type, actor: null, payload };
    return new Promise((resolve) => {
      this.pending.set(command, { ...pending, resolve });
      this.host.enqueue(command);
    });
  }

  /** Runs a DB write after the previous one; never rejects (errors are logged, result null). */
  private db<T>(task: () => Promise<T>): Promise<T | null> {
    const next = this.dbChain.then(task).catch((err: unknown) => {
      this.deps.log.error({ err: loggableError(err) }, 'events: database write failed');
      return null;
    });
    this.dbChain = next;
    return next;
  }

  /** Resolves when every queued DB write settled (tests, disposal). */
  settled(): Promise<void> {
    return this.dbChain.then(() => {});
  }

  // --- tick -------------------------------------------------------------------------------------

  /** After every sim step: resolve commands, then project the step's events. */
  handleTickReport(report: TickReport): void {
    for (const { command, result } of report.commands) {
      const pending = this.pending.get(command);
      if (!pending) continue;
      this.pending.delete(command);
      if (!result.ok) {
        pending.resolve({ ok: false, reason: reasonOf(result.reason) });
        continue;
      }
      if (pending.kind === 'start') {
        const { slot = 'invasion', source = 'gm', by } = pending;
        this.starters.set(slot, { source, by });
      } else if (pending.kind === 'stop') {
        const closes = pending.by === 'maintenance' || pending.by === 'shutdown';
        for (const run of this.runs.values()) {
          if (closes || run.slot === (pending.slot ?? 'invasion')) run.stoppedBy = pending.by;
        }
        this.stopper = pending.by;
      }
      pending.resolve({
        ok: true,
        ...(pending.nameKey !== undefined ? { nameKey: pending.nameKey } : {}),
        ...(pending.kind === 'xp' && pending.factor !== undefined
          ? { factor: pending.factor }
          : {}),
      });
    }
    for (const event of report.events) {
      try {
        switch (event.type) {
          case 'events.phase_changed':
            this.onPhaseChanged(event.payload);
            break;
          case 'events.wave_started':
            this.onWaveStarted(event.payload);
            break;
          case 'events.ended':
            this.onEnded(event.payload);
            break;
          case 'events.reward_delivered':
            this.onRewardDelivered(event.payload);
            break;
          case 'events.reward_forfeited':
            this.deps.metrics.eventRewards.inc({ result: 'forfeited' });
            this.deps.log.info(
              { event: event.payload.eventId, characterId: event.payload.characterId },
              'events: held reward forfeited',
            );
            break;
          case 'events.xp_boost_changed':
            this.onXpBoostChanged(event.payload);
            break;
          case 'events.chain_step_ended': {
            const { chainId: chain, step, outcome } = event.payload;
            this.deps.metrics.eventChainSteps.inc({ chain, step, outcome });
            break;
          }
          case 'events.chain_changed':
            this.chains?.onChanged(event.payload);
            break;
          case 'events.chain_unsaved':
            this.chains?.onUnsaved(event.payload);
            break;
          case 'events.aftermath_changed':
            this.chains?.onAftermath(event.payload);
            break;
          default:
            break;
        }
      } catch (err) {
        this.deps.log.error(
          { err: loggableError(err), event: event.type },
          'events: handler failed',
        );
      }
    }
    this.starters.clear();
    this.stopper = null;
  }

  /** After every step: throttled `mobsLeft` re-broadcast, `event_progress`, gauges. */
  afterStep(): void {
    const { sim, metrics, zoneId } = this.deps;
    // A manual boost ends at `manual_max_hours` even without a poll (EVENTS_POLL_INTERVAL_S=0).
    const manualEnd = this.manual?.endsAtMs ?? null;
    if (manualEnd !== null && this.deps.now() >= manualEnd) {
      this.applyEffectiveBoost(this.deps.now(), false);
    }
    this.chains?.afterStep();
    const run = eventRunOf(sim.world);
    const step = this.chains?.run() ?? null;
    metrics.eventMobsAlive.set({ zone: zoneId }, (run?.mobsLeft ?? 0) + (step?.mobsLeft ?? 0));
    if (step) this.followStep(step);
    if (run === null) return;
    const nowMs = sim.clock.nowMs;
    const track = this.runs.get(run.runId);
    if (
      track &&
      run.phase === 'running' &&
      run.mobsLeft !== track.sentMobsLeft &&
      nowMs - track.sentMobsLeftAtMs >= EVENT_LIMITS.mobsLeftIntervalMs
    ) {
      this.broadcastInvasion(track, run.phase, run.wave, run.deadlineMs, null);
    }
    if (run.phase === 'running') this.sendProgress('invasion', run.eventId, false);
  }

  /** R2.3: `event_state` of a running step: at once when a fire goes out or the store is in danger, `mobsLeft` throttled. */
  private followStep(step: ChainRunView): void {
    const track = this.runs.get(step.runId);
    if (!track || step.phase !== 'running') return;
    track.progress = { need: step.need, done: step.done };
    const nowMs = this.deps.sim.clock.nowMs;
    const isDue =
      step.mobsLeft !== track.sentMobsLeft &&
      nowMs - track.sentMobsLeftAtMs >= EVENT_LIMITS.mobsLeftIntervalMs;
    if (isDue || stepKeyOf(step) !== track.sentStep) this.broadcastStep(track, step);
    this.sendProgress('chain', step.eventId, false);
  }

  private broadcastStep(track: RunTrack, step: ChainRunView): void {
    if (!this.chains) return;
    track.sentMobsLeft = step.mobsLeft;
    track.sentMobsLeftAtMs = this.deps.sim.clock.nowMs;
    track.sentStep = stepKeyOf(step);
    this.host.broadcast('event_state', this.chains.stateOf(step));
  }

  /** `event_progress` to every live contributor (throttled unless `final`). */
  private sendProgress(slot: EventSlot, eventId: string, final: boolean): void {
    const { sim } = this.deps;
    const nowMs = sim.clock.nowMs;
    for (const binding of this.host.liveBindings()) {
      const view = contributionOf(sim.world, binding.characterId, slot);
      if (view === null || view.points <= 0) continue;
      const share = Math.round(view.share * 1000) / 1000;
      const key = progressKey(slot, binding.characterId);
      const last = this.progressSent.get(key);
      if (!final && last !== undefined) {
        if (nowMs - last.atMs < EVENT_LIMITS.progressIntervalMs) continue;
        if (
          Math.abs(share - last.share) < EVENT_LIMITS.progressMinDelta &&
          last.eligible === view.eligible
        ) {
          continue;
        }
      }
      this.progressSent.set(key, { share, eligible: view.eligible, atMs: nowMs });
      binding.client.send('event_progress', { id: eventId, share, eligible: view.eligible });
    }
  }

  /**
   * After `self` (spawn, takeover, reconnection): the active invasion and boost, the own
   * contribution, and the rewards that were delivered while the character had no connection. R2.3: a client that comes back to
   * its seat still shows what it knew, so of the chains it is also told what ended meanwhile.
   */
  sendJoinState(client: EventsClient, characterId: string, isBack = false): void {
    const run = eventRunOf(this.deps.sim.world);
    if (run !== null) {
      const track = this.runs.get(run.runId);
      if (track) {
        client.send(
          'event_state',
          this.invasionState(track, run.phase, run.wave, run.deadlineMs, run.outcome),
        );
      }
      if (run.phase === 'running' || run.phase === 'success') {
        this.sendOwnProgress(client, characterId, 'invasion', run.eventId);
      }
    }
    const step = this.chains?.run() ?? null;
    if (step && this.chains) {
      client.send('event_state', this.chains.stateOf(step));
      if (step.phase !== 'announced') {
        this.sendOwnProgress(client, characterId, 'chain', step.eventId);
      }
    }
    if (isBack && this.chains && !step) {
      const last = [...this.runs.values()].find(({ slot }) => slot === 'chain');
      if (last) client.send('event_state', endedStateOf(last));
    }
    this.chains?.sendAftermaths(client, isBack);
    const boost = this.boostState();
    if (boost.phase === 'running') client.send('event_state', boost);
    const rewards = this.unsentRewards.get(characterId) ?? [];
    this.unsentRewards.delete(characterId);
    for (const reward of rewards) client.send('event_reward', reward);
  }

  /**
   * The client starts with no contribution on a new room: send the current one at once (the throttle of `sendProgress` would
   * hold a steady share back for the whole run).
   */
  private sendOwnProgress(
    client: EventsClient,
    characterId: string,
    slot: EventSlot,
    eventId: string,
  ): void {
    const view = contributionOf(this.deps.sim.world, characterId, slot);
    if (view === null || view.points <= 0) return;
    const share = Math.round(view.share * 1000) / 1000;
    const { eligible } = view;
    this.progressSent.set(progressKey(slot, characterId), {
      share,
      eligible,
      atMs: this.deps.sim.clock.nowMs,
    });
    client.send('event_progress', { id: eventId, share, eligible });
  }

  /**
   * Maintenance drain / SIGTERM: stops a run (`aborted`, no rewards) before the despawns, so the
   * stop runs in the step the drain waits for. Rewards of a run already in `success` keep being
   * delivered (the drain waits for in-flight transactions). New starts are refused while the host
   * reports `isClosed()` (`server_closed`). R2.3: a chain ends its run the same way, its row keeps the step.
   */
  drain(reason: 'maintenance' | 'shutdown'): void {
    if (this.events === undefined) return;
    // A start queued before the zone closed runs in the same step as this stop (commands keep
    // their order), so it is stopped too.
    const startQueued = [...this.pending.values()].some((pending) => pending.kind === 'start');
    this.chains?.closing();
    const { world } = this.deps.sim;
    if (eventRunOf(world) === null && chainRunOf(world) === null && !startQueued) return;
    void this.stopInvasion(reason, reason);
  }

  dispose(): void {
    this.disposed = true;
    this.chains?.dispose();
    this.interval?.clear();
    this.interval = null;
    for (const { resolve } of this.pending.values()) resolve({ ok: false, reason: 'error' });
    this.pending.clear();
    this.deps.metrics.eventMobsAlive.remove({ zone: this.deps.zoneId });
    this.deps.metrics.xpBoostFactor.remove({ zone: this.deps.zoneId });
  }

  // --- sim events -------------------------------------------------------------------------------

  private trackOf(runId: number, eventId: string, waves: number, step?: string): RunTrack {
    let track = this.runs.get(runId);
    if (track) return track;
    const slot: EventSlot = step === undefined ? 'invasion' : 'chain';
    const invasion = step === undefined ? invasionOf(this.events, eventId) : undefined;
    const starter = this.starterOf(runId, slot);
    const nowMs = this.deps.now();
    const { repository, zoneId, metrics, log } = this.deps;
    const dbId =
      repository === null
        ? Promise.resolve(null)
        : this.db(async () => {
            // R2.3: a chain ends at its start on purpose, see `event_run.ends_at` in the schema.
            const ofChain = step === undefined ? {} : { step, endsAt: new Date(nowMs) };
            const result = await repository.startRun(
              {
                eventId,
                kind: slot,
                zoneId,
                startedBy: starter.by,
                endsAt: invasion
                  ? new Date(nowMs + (invasion.announce_s + invasion.duration_s) * 1000)
                  : null,
                ...ofChain,
              },
              new Date(nowMs),
            );
            if (result.ok) return result.run.id;
            // A row the process could not close (crash between start and end): close it now.
            log.warn({ run: result.run.id }, `events: an ${slot} row was still open; closing it`);
            await repository.endRun(
              result.run.id,
              { outcome: 'aborted', endedBy: 'server' },
              new Date(nowMs),
            );
            const retry = await repository.startRun(
              { eventId, kind: slot, zoneId, startedBy: starter.by, ...ofChain },
              new Date(nowMs),
            );
            return retry.ok ? retry.run.id : null;
          });
    track = {
      runId,
      eventId,
      slot,
      step,
      nameKey: eventNameKeyOf(this.events, eventId) ?? eventId,
      waves,
      progress: null,
      sentStep: '',
      dbId,
      stoppedBy: null,
      sentMobsLeft: -1,
      sentMobsLeftAtMs: Number.NEGATIVE_INFINITY,
    };
    // Only the latest run of a slot matters; older tracks are dropped once a new one starts.
    for (const old of [...this.runs.values()]) {
      if (old.slot === slot) this.runs.delete(old.runId);
    }
    this.runs.set(runId, track);
    for (const key of [...this.progressSent.keys()]) {
      if (key.startsWith(progressKey(slot, ''))) this.progressSent.delete(key);
    }
    metrics.eventsStarted.inc({ event: eventId, source: starter.source });
    log.info(
      { runId, event: eventId, ...(step !== undefined && { step }), ...starter },
      `events: ${slot} started`,
    );
    return track;
  }

  /** Who started the run: a command of this step, or for a chain also somebody being there, the step before, a restart. */
  private starterOf(runId: number, slot: EventSlot): { source: RunSourceLabel; by: string } {
    if (slot === 'chain') {
      const run = chainRunOf(this.deps.sim.world);
      if (run?.runId === runId && run.cause !== 'command') {
        const label = CHAIN_START_LABELS[run.cause];
        return { source: label, by: label };
      }
    }
    const starter = this.starters.get(slot) ?? { source: 'gm' as const, by: 'unknown' };
    this.starters.delete(slot);
    return starter;
  }

  private onPhaseChanged(event: SimEvents['events.phase_changed']): void {
    if (event.step !== undefined) return this.onStepPhase(event, event.step);
    const track = this.trackOf(event.runId, event.eventId, event.waves);
    const name = track.nameKey;
    const deadline = event.deadlineMs ?? null;
    this.broadcastInvasion(track, event.phase, event.wave, deadline, event.outcome ?? null);
    switch (event.phase) {
      case 'announced': {
        const seconds =
          deadline === null
            ? 0
            : Math.max(0, Math.ceil((deadline - this.deps.sim.clock.nowMs) / 1000));
        this.system(EVENT_SYSTEM_KEYS.announced, { name, seconds });
        break;
      }
      case 'running':
        this.system(EVENT_SYSTEM_KEYS.started, { name });
        break;
      case 'success':
        this.system(EVENT_SYSTEM_KEYS.success, { name });
        this.sendProgress('invasion', event.eventId, true);
        break;
      case 'failure':
        this.system(EVENT_SYSTEM_KEYS.failure, { name });
        break;
      case 'ended':
        break;
    }
  }

  /** R2.3: a step of a chain. The zone hears the words of the step once, the rest is on the banner. */
  private onStepPhase(event: SimEvents['events.phase_changed'], step: string): void {
    if (!this.chains?.has(event.eventId)) return;
    const track = this.trackOf(event.runId, event.eventId, event.waves, step);
    // In the tick a step ends the next one may already be there: its state must not go out under the old one's phase.
    const run = this.chains.run();
    if (event.phase === 'ended') {
      this.host.broadcast('event_state', {
        ...endedStateOf(track),
        ...(event.outcome !== undefined && { outcome: event.outcome }),
      });
      return;
    }
    const isCurrent = run?.runId === event.runId && run.phase === event.phase;
    if (isCurrent) {
      track.progress = { need: run.need, done: run.done };
      this.broadcastStep(track, run);
    }
    if (event.phase === 'announced') this.chains.announce(event.eventId, step);
    // The part that decides the reward: after a lost step it is paid too.
    if (isCurrent && (event.phase === 'success' || event.phase === 'failure')) {
      this.sendProgress('chain', event.eventId, true);
    }
  }

  private onWaveStarted(event: SimEvents['events.wave_started']): void {
    // A wave of a chain is in the next `event_state` of its step (`followStep`).
    if (this.chains?.has(event.eventId)) return;
    const track = this.trackOf(event.runId, event.eventId, event.waves);
    const run = eventRunOf(this.deps.sim.world);
    if (event.wave >= 2) {
      this.broadcastInvasion(track, 'running', event.wave, run?.deadlineMs ?? null, null);
      this.system(EVENT_SYSTEM_KEYS.wave, {
        name: track.nameKey,
        wave: event.wave,
        waves: event.waves,
      });
    }
  }

  private onEnded(event: SimEvents['events.ended']): void {
    const track = this.trackOf(event.runId, event.eventId, event.waves, event.step);
    const { need: waves, done: wavesCleared } = track.progress ?? {
      need: event.waves,
      done: event.wavesCleared,
    };
    const { repository, metrics, log } = this.deps;
    metrics.eventsEnded.inc({ event: event.eventId, outcome: event.outcome });
    if (event.outcome === 'stopped' || event.outcome === 'aborted') {
      this.system(EVENT_SYSTEM_KEYS.stopped, { name: track.nameKey });
    }
    const endedBy =
      event.outcome === 'success' || event.outcome === 'failure'
        ? 'sim'
        : (track.stoppedBy ?? this.stopper ?? event.outcome);
    log.info(
      {
        runId: event.runId,
        event: event.eventId,
        ...(event.step !== undefined && { step: event.step }),
        outcome: event.outcome,
        waves: `${wavesCleared}/${waves}`,
        contributors: event.contributors,
        eligible: event.eligible,
      },
      `events: ${track.slot} ended`,
    );
    if (repository === null) return;
    const nowMs = this.deps.now();
    void this.db(async () => {
      const id = await track.dbId;
      if (id === null) return;
      await repository.endRun(
        id,
        {
          outcome: event.outcome,
          endedBy,
          wavesTotal: waves,
          wavesCleared,
          contributors: event.contributors,
          rewarded: event.eligible,
        },
        new Date(nowMs),
      );
    });
  }

  private onRewardDelivered(event: SimEvents['events.reward_delivered']): void {
    const result = event.inventoryFailed
      ? 'inventory_failed'
      : event.xpForfeited
        ? 'xp_forfeited'
        : event.itemsForfeited
          ? 'items_forfeited'
          : 'delivered';
    this.deps.metrics.eventRewards.inc({ result });
    const nameKey = eventNameKeyOf(this.events, event.eventId) ?? event.eventId;
    const message: ServerMessages['event_reward'] = {
      id: event.eventId,
      nameKey,
      xp: event.xp,
      sp: event.sp,
      currency: event.currency,
      items: event.items.slice(0, EVENT_LIMITS.maxRewardItems).map(({ itemId, qty }) => ({
        itemId,
        qty,
      })),
      ...(event.itemsForfeited ? { itemsForfeited: true } : {}),
      ...(event.xpForfeited ? { xpForfeited: true } : {}),
      ...(event.partial && { partial: event.partial }),
    };
    if (!this.host.sendToEntity(event.entity, 'event_reward', message)) {
      const waiting = this.unsentRewards.get(event.characterId) ?? [];
      if (waiting.length === 0 && this.unsentRewards.size >= UNSENT_REWARDS_MAX) {
        const oldest = this.unsentRewards.keys().next().value;
        if (oldest !== undefined) this.unsentRewards.delete(oldest);
      }
      this.unsentRewards.set(event.characterId, [...waiting, message]);
    }
    this.deps.log.info(
      { event: event.eventId, characterId: event.characterId, result },
      'events: reward delivered',
    );
  }

  private onXpBoostChanged(event: SimEvents['events.xp_boost_changed']): void {
    const { metrics, zoneId } = this.deps;
    metrics.xpBoostFactor.set({ zone: zoneId }, event.factor);
    this.host.broadcast('event_state', this.boostState());
    if (event.factor > 1) this.system(EVENT_SYSTEM_KEYS.xpBoostOn, { factor: event.factor });
    else if (event.previous > 1) this.system(EVENT_SYSTEM_KEYS.xpBoostOff, {});
  }

  // --- messages ---------------------------------------------------------------------------------

  private system(i18nKey: string, params: Record<string, string | number>): void {
    this.host.broadcast(
      'system_msg',
      Object.keys(params).length > 0 ? { i18nKey, params } : { i18nKey },
    );
  }

  /** Epoch ms of a sim deadline (`clock.nowMs` based). */
  private wallOf(deadlineMs: number): number {
    return Math.max(0, Math.round(this.deps.now() + (deadlineMs - this.deps.sim.clock.nowMs)));
  }

  private invasionState(
    track: RunTrack,
    phase: EventStateMessage['phase'],
    wave: number,
    deadlineMs: number | null,
    outcome: EventOutcome | null,
  ): EventStateMessage {
    const message: EventStateMessage = {
      id: track.eventId,
      kind: 'invasion',
      nameKey: track.nameKey,
      phase,
      wave: Math.max(0, Math.min(wave, track.waves)),
      waves: track.waves,
    };
    if (phase === 'running') {
      message.mobsLeft = eventRunOf(this.deps.sim.world)?.mobsLeft ?? 0;
    }
    if ((phase === 'announced' || phase === 'running') && deadlineMs !== null) {
      const endsAt = this.wallOf(deadlineMs);
      message.endsAt = endsAt;
      message.remainingMs = Math.max(0, endsAt - this.deps.now());
    }
    if (outcome !== null && phase !== 'announced' && phase !== 'running') message.outcome = outcome;
    return message;
  }

  private broadcastInvasion(
    track: RunTrack,
    phase: EventStateMessage['phase'],
    wave: number,
    deadlineMs: number | null,
    outcome: EventOutcome | null,
  ): void {
    const message = this.invasionState(track, phase, wave, deadlineMs, outcome);
    if (message.mobsLeft !== undefined) {
      track.sentMobsLeft = message.mobsLeft;
      track.sentMobsLeftAtMs = this.deps.sim.clock.nowMs;
    }
    this.host.broadcast('event_state', message);
  }

  /** The XP boost as `event_state` (`running` while the effective factor > 1). */
  private boostState(): EventStateMessage {
    const { factor, source } = xpBoostOf(this.deps.sim.world);
    if (factor <= 1) {
      return {
        id: XP_BOOST_EVENT_ID,
        kind: 'xp_boost',
        nameKey: XP_BOOST_NAME_KEY,
        phase: 'ended',
      };
    }
    const message: EventStateMessage = {
      id: XP_BOOST_EVENT_ID,
      kind: 'xp_boost',
      nameKey: XP_BOOST_NAME_KEY,
      phase: 'running',
      xpFactor: Math.min(factor, EVENT_LIMITS.maxXpFactor),
    };
    if (source !== null) message.xpSource = source;
    if (this.boostEndsAtMs !== null) {
      const nowMs = this.deps.now();
      message.endsAt = Math.max(0, this.boostEndsAtMs);
      message.remainingMs = Math.max(0, this.boostEndsAtMs - nowMs);
    }
    return message;
  }
}
