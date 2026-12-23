/**
 * Tick p99 of a bot run from the server's Prometheus text exposition (docs/milestones/M2.md §8.2):
 * the bucket counts of `ronnage_tick_duration_ms` are read before and after the run, and the p99
 * is estimated from the delta like PromQL's `histogram_quantile`. Pure apart from `fetchMetrics`.
 */

export const TICK_HISTOGRAM = 'ronnage_tick_duration_ms';
/** M4.15 (ADR 0048): all path and route searches of one tick. */
export const SEARCH_TICK_HISTOGRAM = 'ronnage_path_search_tick_ms';

/** Cumulative histogram: upper bounds ascending (last = +Inf) and cumulative counts. */
export interface Histogram {
  bounds: number[];
  counts: number[];
}

function parseLabels(raw: string): Map<string, string> {
  const labels = new Map<string, string>();
  const pattern = /([a-zA-Z_][a-zA-Z0-9_]*)="((?:[^"\\]|\\.)*)"/g;
  for (const match of raw.matchAll(pattern)) labels.set(match[1] as string, match[2] as string);
  return labels;
}

function parseBound(le: string): number {
  if (le === '+Inf' || le === 'Inf') return Number.POSITIVE_INFINITY;
  return Number(le);
}

/**
 * Buckets of the histogram `name`, summed over all other label sets (e.g. every zone). Returns
 * null when the exposition has no such histogram.
 */
export function parseHistogram(text: string, name: string): Histogram | null {
  const byBound = new Map<number, number>();
  const prefix = `${name}_bucket`;
  for (const line of text.split('\n')) {
    if (!line.startsWith(prefix)) continue;
    const match = /^([a-zA-Z_:][a-zA-Z0-9_:]*)(?:\{([^}]*)\})?\s+(\S+)/.exec(line);
    if (!match || match[1] !== prefix) continue;
    const le = parseLabels(match[2] ?? '').get('le');
    const value = Number(match[3]);
    if (le === undefined || !Number.isFinite(value)) continue;
    const bound = parseBound(le);
    if (Number.isNaN(bound)) continue;
    byBound.set(bound, (byBound.get(bound) ?? 0) + value);
  }
  if (byBound.size === 0) return null;
  const bounds = [...byBound.keys()].sort((a, b) => a - b);
  return { bounds, counts: bounds.map((b) => byBound.get(b) as number) };
}

/** `end - start` per bucket (a missing start counts as all zeros, e.g. a fresh server). */
export function histogramDelta(start: Histogram | null, end: Histogram): Histogram {
  const before = new Map<number, number>();
  start?.bounds.forEach((bound, i) => before.set(bound, start.counts[i] as number));
  return {
    bounds: [...end.bounds],
    counts: end.bounds.map((bound, i) =>
      Math.max(0, (end.counts[i] as number) - (before.get(bound) ?? 0)),
    ),
  };
}

/**
 * Quantile `q` (0..1) like PromQL `histogram_quantile`: linear interpolation inside the bucket
 * that holds the rank; a rank in the +Inf bucket returns the largest finite bound. Null without
 * observations.
 */
export function histogramQuantile(histogram: Histogram, q: number): number | null {
  const { bounds, counts } = histogram;
  const total = counts[counts.length - 1] ?? 0;
  if (total <= 0) return null;
  const rank = q * total;
  let prevBound = 0;
  let prevCount = 0;
  for (let i = 0; i < bounds.length; i++) {
    const bound = bounds[i] as number;
    const count = counts[i] as number;
    if (count >= rank) {
      if (bound === Number.POSITIVE_INFINITY) return prevBound;
      if (count === prevCount) return bound;
      return prevBound + ((bound - prevBound) * (rank - prevCount)) / (count - prevCount);
    }
    prevBound = bound === Number.POSITIVE_INFINITY ? prevBound : bound;
    prevCount = count;
  }
  return prevBound;
}

/** Fetches the exposition text; throws with a short reason on failure. */
export async function fetchMetrics(url: string, timeoutMs = 5_000): Promise<string> {
  const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(`GET ${url}: HTTP ${response.status}`);
  return response.text();
}

/** M6.2: resident memory of the server process (prom-client default metric, `ronnage_` prefix). */
export const RSS_GAUGE = 'ronnage_process_resident_memory_bytes';

/**
 * Value of a gauge or counter `name` (summed over its label sets); null when the exposition has
 * no sample of it.
 */
export function parseGauge(text: string, name: string): number | null {
  let total: number | null = null;
  for (const line of text.split('\n')) {
    if (!line.startsWith(name)) continue;
    const match = /^([a-zA-Z_:][a-zA-Z0-9_:]*)(?:\{[^}]*\})?\s+(\S+)/.exec(line);
    if (!match || match[1] !== name) continue;
    const value = Number(match[2]);
    if (Number.isFinite(value)) total = (total ?? 0) + value;
  }
  return total;
}
