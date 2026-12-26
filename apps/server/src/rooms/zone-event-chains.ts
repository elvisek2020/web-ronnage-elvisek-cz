/**
 * R2.3 (docs/modules/events.md, "Řetěz na serveru"): the half of `ZoneEvents` that belongs to chains of events. The simulation
 * decides everything; this class
 * - brings a chain back after a start of the room: held (`events.chain_hold`), its row turned into the time that is left
 *   (`events.chain_restore`), then let go;
 * - stores every change of the state and answers the awaited ones (`events.chain_saved`): only then a step pays. A write that
 *   failed is tried again at every poll and answered when it gets through (after `CHAIN_SAVE_WAIT_MS` the simulation goes on by
 *   itself and takes no answer any more);
 * - holds the chains while the zone is closed and lets them go when a maintenance is cancelled;
 * - builds `event_state` of the kind `chain` and sends `event_aftermath` and the words of the zone.
 * It exists only when the content has a chain for this zone: without one nothing is read, stored or queued.
 */
import type { EventChain } from '@ronnage/content-schema';
import type { EventAftermathMessage, EventStateMessage } from '@ronnage/protocol';
import {
  chainRunOf,
  chainStateOf,
  EVENTS_COMMANDS,
  type ChainHoldPayload,
  type ChainRestorePayload,
  type ChainRunView,
  type ChainSavedPayload,
  type Command,
  type SimEvents,
  type Simulation,
} from '@ronnage/sim';
import type { EventChainRecord, EventRepository } from '../events/types';
import { type Logger, loggableError } from '../logger';
import type { ServerMetrics } from '../metrics';

/** How a step came to begin, as the metric and `event_run.started_by` say it. */
export const CHAIN_START_LABELS = {
  presence: 'presence',
  step: 'chain',
  resume: 'restart',
} as const satisfies Partial<Record<ChainRunView['cause'], string>>;

export interface ZoneEventChainsDeps {
  readonly zoneId: string;
  readonly sim: Simulation;
  readonly metrics: ServerMetrics;
  readonly log: Logger;
  /** Wall clock (epoch ms). */
  readonly now: () => number;
  readonly chains: readonly EventChain[];
  readonly repository: EventRepository | null;
}

/** Parts of `ZoneEventsHost`, and what `ZoneEvents` itself lends. */
export interface ZoneEventChainsHost {
  broadcast(type: 'event_aftermath', message: EventAftermathMessage): void;
  enqueue(command: Command): void;
  isClosed(): boolean;
  /** Writes one after another; null when the write failed (logged). */
  db<T>(task: () => Promise<T>): Promise<T | null>;
  system(i18nKey: string): void;
}

/** A state on its way to the database. */
interface Unsaved {
  readonly row: Omit<EventChainRecord, 'updatedAt'>;
  /** The answer the step waits for, null when it waits for none. */
  readonly saveId: number | null;
  isUnderWay: boolean;
}

export class ZoneEventChains {
  private readonly chains: ReadonlyMap<string, EventChain>;
  /** The latest state of a chain until it is stored, by chain. */
  private readonly unsaved = new Map<string, Unsaved>();
  /** The rows were not read yet: held, and read again at the next poll. */
  private restored = false;
  private heldByClosing = false;
  private disposed = false;

  constructor(
    private readonly deps: ZoneEventChainsDeps,
    private readonly host: ZoneEventChainsHost,
  ) {
    this.chains = new Map(deps.chains.map((chain) => [chain.id, chain]));
  }

  has(chainId: string): boolean {
    return this.chains.has(chainId);
  }

  // --- start, poll, close --------------------------------------------------------------------------------

  /** Before the first step: nothing starts until the rows are read. */
  hold(hold = true): void {
    this.host.enqueue({
      type: EVENTS_COMMANDS.chainHold,
      actor: null,
      payload: { hold } satisfies ChainHoldPayload,
    });
  }

  /** Reads the rows and lets the chains go; after a failure the next poll tries again. */
  async restore(): Promise<void> {
    const { repository, zoneId, log, now } = this.deps;
    if (this.restored || this.disposed) return;
    let rows: EventChainRecord[];
    try {
      rows = (await repository?.chains(zoneId)) ?? [];
    } catch (err) {
      log.error({ err: loggableError(err) }, 'events: reading the chains failed, they wait');
      return;
    }
    if (this.restored || this.disposed) return;
    this.restored = true;
    const nowMs = now();
    const left = (at: Date | null | undefined): number =>
      at ? Math.max(0, at.getTime() - nowMs) : 0;
    for (const { chainId, step, aftermath, nextAt, updatedAt } of rows) {
      if (!this.chains.has(chainId)) continue;
      const payload: ChainRestorePayload = {
        chainId,
        step,
        aftermath: aftermath?.id ?? null,
        aftermathLeftMs: left(aftermath?.until),
        nextInMs: left(nextAt),
        ageMs: Math.max(0, nowMs - updatedAt.getTime()),
      };
      this.host.enqueue({ type: EVENTS_COMMANDS.chainRestore, actor: null, payload });
      log.info({ ...payload }, 'events: chain restored');
    }
    if (this.host.isClosed()) this.heldByClosing = true;
    else this.hold(false);
  }

  /** Every EVENTS_POLL_INTERVAL_S: what the database refused before. */
  async poll(): Promise<void> {
    await this.restore();
    for (const change of [...this.unsaved.values()]) {
      // Asked again right before the write: while another chain was stored a newer state may have come, and it must stay the last.
      const isLatest = this.unsaved.get(change.row.chainId) === change;
      if (isLatest && !change.isUnderWay) await this.save(change);
    }
  }

  /** The zone closes: held first, so the stop that follows is not undone in the same step. */
  closing(): void {
    this.heldByClosing = true;
    this.hold();
  }

  /** After every step: a cancelled maintenance opens the zone again. */
  afterStep(): void {
    if (!this.heldByClosing || this.host.isClosed()) return;
    this.heldByClosing = false;
    this.hold(false);
  }

  dispose(): void {
    this.disposed = true;
    for (const [chain, { aftermaths }] of this.chains) {
      for (const aftermath of Object.keys(aftermaths)) {
        this.deps.metrics.eventAftermath.remove({ chain, aftermath });
      }
    }
  }

  // --- the state that survives ------------------------------------------------------------------------------

  /** `events.chain_changed`: stored, then answered when the step waits for it. */
  onChanged(event: SimEvents['events.chain_changed']): void {
    const { chainId, saveId, awaited, state } = event;
    if (!this.chains.has(chainId)) return;
    const nowMs = this.deps.now();
    const at = (simMs: number) => new Date(nowMs + simMs - this.deps.sim.clock.nowMs);
    const row = {
      zoneId: this.deps.zoneId,
      chainId,
      step: state.step,
      aftermath: state.aftermath && { id: state.aftermath.id, until: at(state.aftermath.untilMs) },
      nextAt: state.step === null ? at(Math.max(state.nextAtMs, 0)) : null,
    };
    const change = { row, saveId: awaited ? saveId : null, isUnderWay: false };
    this.unsaved.set(chainId, change);
    void this.save(change);
  }

  /** `updated_at` is the moment of the write: its age decides whether a step begins again. The host writes in the order of the calls. */
  private async save(change: Unsaved): Promise<void> {
    const { row, saveId } = change;
    const { repository, metrics } = this.deps;
    if (repository !== null) {
      change.isUnderWay = true;
      const ok = await this.host.db(async () => {
        await repository.saveChain(row, new Date(this.deps.now()));
        return true;
      });
      change.isUnderWay = false;
      metrics.eventChainSaves.inc({ result: ok ? 'saved' : 'failed' });
      if (!ok) return;
    }
    if (this.unsaved.get(row.chainId) === change) this.unsaved.delete(row.chainId);
    if (saveId === null || this.disposed) return;
    this.host.enqueue({
      type: EVENTS_COMMANDS.chainSaved,
      actor: null,
      payload: { chainId: row.chainId, saveId } satisfies ChainSavedPayload,
    });
  }

  onUnsaved({ chainId, saveId }: SimEvents['events.chain_unsaved']): void {
    this.deps.metrics.eventChainSaves.inc({ result: 'timeout' });
    this.deps.log.error(
      { chain: chainId, saveId },
      'events: the state of a chain was not stored in time, it goes on in memory (a crash now repeats the step)',
    );
  }

  // --- messages ------------------------------------------------------------------------------------------------

  /** The running step, when it is a chain of this zone. */
  run(): ChainRunView | null {
    const run = chainRunOf(this.deps.sim.world);
    return run && this.chains.has(run.eventId) ? run : null;
  }

  /** The state of the running step as every client gets it. */
  stateOf(run: ChainRunView): EventStateMessage {
    const { clock } = this.deps.sim;
    const message: EventStateMessage = {
      id: run.eventId,
      kind: 'chain',
      nameKey: run.nameKey,
      phase: run.phase,
      step: run.step,
    };
    const isOver = run.phase === 'success' || run.phase === 'failure';
    if (!isOver) {
      message.remainingMs = Math.max(0, Math.round(run.deadlineMs - clock.nowMs));
      message.endsAt = Math.round(this.deps.now()) + message.remainingMs;
    }
    if (run.phase !== 'announced') {
      message.need = run.need;
      message.done = Math.min(run.done, run.need);
      if (run.kind === 'douse') message.out = run.out;
    }
    if (run.phase === 'running') {
      message.mobsLeft = run.mobsLeft;
      if (run.kind === 'defend') {
        message.wave = run.wave;
        message.waves = run.waves;
      }
      if (run.threat) {
        const { count, need, lostAtMs } = run.threat;
        message.threat = {
          count,
          need,
          ...(lostAtMs !== null && {
            remainingMs: Math.max(0, Math.round(lostAtMs - clock.nowMs)),
          }),
        };
      }
    }
    if (isOver && run.outcome !== null) message.outcome = run.outcome;
    return message;
  }

  /** What the zone hears when a step is announced. */
  announce(chainId: string, step: string): void {
    const notice = this.chains.get(chainId)?.steps[step]?.notice_key;
    if (notice !== undefined) this.host.system(notice);
  }

  onAftermath(event: SimEvents['events.aftermath_changed']): void {
    const { chainId, aftermath, untilMs } = event;
    const chain = this.chains.get(chainId);
    if (!chain) return;
    const { metrics, log } = this.deps;
    for (const id of Object.keys(chain.aftermaths)) {
      metrics.eventAftermath.set({ chain: chainId, aftermath: id }, id === aftermath ? 1 : 0);
    }
    this.host.broadcast('event_aftermath', this.aftermathMessage(chain, aftermath, untilMs));
    const notice = aftermath === null ? undefined : chain.aftermaths[aftermath]?.notice_key;
    if (notice !== undefined) this.host.system(notice);
    log.info({ chain: chainId, aftermath }, 'events: aftermath of a chain changed');
  }

  private aftermathMessage(
    chain: EventChain,
    aftermath: string | null,
    untilMs: number | null,
  ): EventAftermathMessage {
    const lasting = aftermath === null ? undefined : chain.aftermaths[aftermath];
    if (!lasting || untilMs === null) return { id: chain.id, aftermath: null };
    return {
      id: chain.id,
      aftermath,
      nameKey: lasting.name_key,
      remainingMs: Math.max(0, Math.round(untilMs - this.deps.sim.clock.nowMs)),
    };
  }

  /** After every `self`: the aftermaths that last, for whoever `isBack` on its seat also that the others are over. The running step is sent by `ZoneEvents`. */
  sendAftermaths(
    client: { send(type: 'event_aftermath', message: EventAftermathMessage): void },
    isBack = false,
  ): void {
    const { world, clock } = this.deps.sim;
    const running = this.run()?.eventId;
    for (const chain of this.chains.values()) {
      const lasting = chainStateOf(world, chain.id)?.aftermath;
      // While the result of its last step is shown the state already holds what follows. Another chain may run beside it.
      if (lasting && chain.id !== running && lasting.untilMs > clock.nowMs) {
        client.send('event_aftermath', this.aftermathMessage(chain, lasting.id, lasting.untilMs));
      } else if (isBack) {
        client.send('event_aftermath', this.aftermathMessage(chain, null, null));
      }
    }
  }
}
