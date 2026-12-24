/**
 * M4.19 (docs/milestones/M4.19.md §4): what a load test measures about this process, one `StepRecorder` per
 * step, and the guard that ends a test the server cannot carry. No clock of their own: the director passes
 * the time. Nothing here exists outside a load test, so it costs nothing then.
 */
import { monitorEventLoopDelay } from 'node:perf_hooks';
import type { BotsLoadPlace, BotsLoadStep } from '@ronnage/protocol';
import { ProcessMeter } from './process-meter';

/** Delay of the event loop since the last `read` (ms). */
export interface LoopReading {
  readonly p99Ms: number;
  readonly maxMs: number;
}

export interface LoopMeter {
  read(): LoopReading;
  stop(): void;
}

/** How often the histogram looks. It records the time between two looks, so this much is no delay. */
const LOOP_RESOLUTION_MS = 10;
const NS_PER_MS = 1e6;

export function createLoopMeter(): LoopMeter {
  const histogram = monitorEventLoopDelay({ resolution: LOOP_RESOLUTION_MS });
  histogram.enable();
  const delayMs = (ns: number) => Math.max(0, ns / NS_PER_MS - LOOP_RESOLUTION_MS);
  return {
    read() {
      const reading =
        histogram.count > 0
          ? { p99Ms: delayMs(histogram.percentile(99)), maxMs: delayMs(histogram.max) }
          : { p99Ms: 0, maxMs: 0 };
      histogram.reset();
      return reading;
    },
    stop: () => histogram.disable(),
  };
}

/** Smallest value that at least `share` of the numbers do not exceed; 0 without numbers. */
export function quantile(sorted: ArrayLike<number>, share: number): number {
  const index = Math.ceil(share * sorted.length) - 1;
  return sorted[Math.min(sorted.length - 1, Math.max(0, index))] ?? 0;
}

const sortedOf = (values: readonly number[]): Float64Array => Float64Array.from(values).sort();
const round = (value: number, digits: number): number => Number(value.toFixed(digits));

export interface StepRecorderOptions {
  readonly place: BotsLoadPlace;
  readonly count: number;
  readonly startedAtMs: number;
  /** Start of the step that is not measured (joining, getting there). */
  readonly settleMs: number;
}

/** What the director knows once per second. */
export interface StepSample {
  readonly nowMs: number;
  /** Bots in the zone. */
  readonly bots: number;
  readonly players: number;
}

export interface StepMeters {
  loop(): LoopMeter;
  process(nowMs: number): Pick<ProcessMeter, 'read'>;
}

export const PROCESS_METERS: StepMeters = {
  loop: createLoopMeter,
  process: (nowMs) => new ProcessMeter(nowMs),
};

export class StepRecorder {
  private ticks: number[] = [];
  /** The start of the step is over and what was measured in it forgotten. */
  private settled = false;
  private measured: {
    readonly sinceMs: number;
    readonly loop: LoopMeter;
    readonly cpu: Pick<ProcessMeter, 'read'>;
    readonly memory: Pick<ProcessMeter, 'read'>;
  } | null = null;
  private joined = 0;
  private players = 0;
  private rssMb = 0;
  private errors = 0;
  /** First and last reading of the counter of messages. */
  private messages: { fromMs: number; from: number; toMs: number; to: number } | null = null;

  constructor(
    private readonly options: StepRecorderOptions,
    private readonly meters: StepMeters = PROCESS_METERS,
  ) {}

  /** Length of every room step. */
  tick(ms: number): void {
    if (this.measured) this.ticks.push(ms);
  }

  /** Failed joins and lost connections, from the start of the step. */
  failed(count: number): void {
    this.errors += count;
  }

  /** The counter of client messages, read at `nowMs`. */
  counted(total: number, nowMs: number): void {
    if (!this.measured) return;
    if (this.messages) Object.assign(this.messages, { toMs: nowMs, to: total });
    else this.messages = { fromMs: nowMs, from: total, toMs: nowMs, to: total };
  }

  sample({ nowMs, bots, players }: StepSample): void {
    this.joined = Math.max(this.joined, bots);
    this.players = Math.max(this.players, players);
    if (!this.settled && nowMs - this.options.startedAtMs >= this.options.settleMs) {
      this.settled = true;
      this.begin(nowMs);
    } else if (this.measured) {
      this.rssMb = Math.max(this.rssMb, this.measured.memory.read(nowMs).rssMb);
    } else {
      this.begin(nowMs);
    }
  }

  private begin(nowMs: number): void {
    this.dispose();
    this.ticks = [];
    this.messages = null;
    this.rssMb = 0;
    const cpu = this.meters.process(nowMs);
    const memory = this.meters.process(nowMs);
    this.measured = { sinceMs: nowMs, loop: this.meters.loop(), cpu, memory };
  }

  /** Time measured after the start of the step; 0 before. */
  measuredMs(nowMs: number): number {
    return this.settled && this.measured ? Math.max(0, nowMs - this.measured.sinceMs) : 0;
  }

  /** The result; the recorder is finished then. A step that did not settle yet has the numbers of its start. */
  finish(nowMs: number): BotsLoadStep {
    const { measured } = this;
    const seconds = measured ? Math.max(0, nowMs - measured.sinceMs) / 1000 : 0;
    const cpu = measured?.cpu.read(nowMs);
    const loop = measured?.loop.read();
    this.dispose();
    const ticks = sortedOf(this.ticks);
    const sum = ticks.reduce((total, ms) => total + ms, 0);
    const span = this.messages ? (this.messages.toMs - this.messages.fromMs) / 1000 : 0;
    return {
      place: this.options.place,
      count: this.options.count,
      joined: this.joined,
      players: this.players,
      seconds: Math.round(seconds),
      tickMeanMs: round(ticks.length > 0 ? sum / ticks.length : 0, 2),
      tickP95Ms: round(quantile(ticks, 0.95), 2),
      tickP99Ms: round(quantile(ticks, 0.99), 2),
      tickMaxMs: round(ticks.at(-1) ?? 0, 2),
      cpuPct: cpu?.cpuPct ?? 0,
      rssMb: Math.max(this.rssMb, cpu?.rssMb ?? 0),
      loopP99Ms: round(loop?.p99Ms ?? 0, 1),
      loopMaxMs: round(loop?.maxMs ?? 0, 1),
      msgsInPerS:
        this.messages && span > 0 ? round((this.messages.to - this.messages.from) / span, 1) : 0,
      errors: this.errors,
    };
  }

  /** Stops measuring without a result. */
  dispose(): void {
    this.measured?.loop.stop();
    this.measured = null;
  }
}

export interface GuardRules {
  readonly tick_p99_ms: number;
  readonly loop_p99_ms: number;
  readonly for_s: number;
}

/**
 * Trouble = for `for_s` seconds without a break the p99 of the ticks of the last `for_s` seconds, or the p99
 * of the event loop delay, was at its limit. Watches the whole test, also while a step settles.
 */
export class LoadGuard {
  /** Ticks since the last check, then one entry per check inside the window. */
  private fresh: number[] = [];
  private window: { atMs: number; ticks: number[] }[] = [];
  private loopBeforeMs = 0;
  private badSinceMs: number | null = null;

  constructor(
    private readonly rules: GuardRules,
    private readonly loop: LoopMeter,
  ) {}

  tick(ms: number): void {
    this.fresh.push(ms);
  }

  /** Once per second; true = end the test. */
  check(nowMs: number): boolean {
    const spanMs = this.rules.for_s * 1000;
    this.window.push({ atMs: nowMs, ticks: this.fresh });
    this.fresh = [];
    this.window = this.window.filter(({ atMs }) => nowMs - atMs < spanMs);
    const ticks = sortedOf(this.window.flatMap((entry) => entry.ticks));
    // A long stall may leave the next second without a single look: the worse of the last two counts.
    const loopMs = this.loop.read().p99Ms;
    const loopP99 = Math.max(loopMs, this.loopBeforeMs);
    this.loopBeforeMs = loopMs;
    const bad =
      quantile(ticks, 0.99) >= this.rules.tick_p99_ms || loopP99 >= this.rules.loop_p99_ms;
    if (!bad) {
      this.badSinceMs = null;
      return false;
    }
    this.badSinceMs ??= nowMs;
    return nowMs - this.badSinceMs >= spanMs;
  }

  stop(): void {
    this.loop.stop();
  }
}
