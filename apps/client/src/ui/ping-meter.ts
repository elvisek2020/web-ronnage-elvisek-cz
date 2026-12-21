/**
 * M4.5 (docs/milestones/M4.5.md §7.9): the HUD ping indicator's model. The app measures the round
 * trip every `PING_INTERVAL_MS` (Colyseus protocol ping); the HUD shows the median of the last
 * `PING_WINDOW` samples with a quality band. Pure, tested in node.
 */

export const PING_INTERVAL_MS = 2000;
export const PING_WINDOW = 5;
/** Upper bounds (exclusive) of the good and ok bands (ms). */
export const PING_GOOD_MS = 100;
export const PING_OK_MS = 250;

export type PingBand = 'good' | 'ok' | 'bad';

export function pingBand(ms: number): PingBand {
  if (ms < PING_GOOD_MS) return 'good';
  if (ms < PING_OK_MS) return 'ok';
  return 'bad';
}

export class PingMeter {
  private samples: number[] = [];

  /** Adds a round trip (ms); negative or non-finite samples are ignored. */
  add(ms: number): void {
    if (!Number.isFinite(ms) || ms < 0) return;
    this.samples.push(ms);
    if (this.samples.length > PING_WINDOW) this.samples.shift();
  }

  /** Median of the window (rounded), null before the first sample. */
  get median(): number | null {
    if (this.samples.length === 0) return null;
    const sorted = [...this.samples].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    const value =
      sorted.length % 2 === 1
        ? (sorted[mid] ?? 0)
        : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
    return Math.round(value);
  }

  get band(): PingBand | null {
    const median = this.median;
    return median === null ? null : pingBand(median);
  }

  /** New connection: forget the old samples. */
  reset(): void {
    this.samples = [];
  }
}
