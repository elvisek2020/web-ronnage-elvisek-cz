/** Wall-clock tick durations of a sim-runner run (CLI output only; never part of the digest). */

export interface TickTimes {
  ticks: number;
  meanMs: number;
  /** M6.2: nearest-rank median. */
  p50Ms: number;
  p99Ms: number;
  maxMs: number;
}

/** Collects one duration per `start`/`stop` pair; times come in from the caller (performance.now). */
export class TickTimer {
  private readonly durations: number[] = [];
  private startedAt: number | undefined;

  start(nowMs: number): void {
    this.startedAt = nowMs;
  }

  stop(nowMs: number): void {
    if (this.startedAt === undefined) return;
    this.durations.push(Math.max(0, nowMs - this.startedAt));
    this.startedAt = undefined;
  }

  summary(): TickTimes {
    const n = this.durations.length;
    if (n === 0) return { ticks: 0, meanMs: 0, p50Ms: 0, p99Ms: 0, maxMs: 0 };
    const sorted = [...this.durations].sort((a, b) => a - b);
    const sum = sorted.reduce((a, b) => a + b, 0);
    // Nearest-rank percentiles.
    const rank = Math.min(n - 1, Math.max(0, Math.ceil(0.99 * n) - 1));
    const median = Math.min(n - 1, Math.max(0, Math.ceil(0.5 * n) - 1));
    return {
      ticks: n,
      meanMs: sum / n,
      p50Ms: sorted[median] as number,
      p99Ms: sorted[rank] as number,
      maxMs: sorted[n - 1] as number,
    };
  }
}

export function formatTickTimes(times: TickTimes): string {
  if (times.ticks === 0) return 'n/a (no ticks)';
  return (
    `mean ${times.meanMs.toFixed(2)} ms, p50 ${times.p50Ms.toFixed(2)} ms, p99 ${times.p99Ms.toFixed(2)} ms, ` +
    `max ${times.maxMs.toFixed(2)} ms over ${times.ticks} ticks`
  );
}
