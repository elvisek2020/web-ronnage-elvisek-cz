import { AI_THINK_SECTION, PATH_SEARCH_SECTION, type SimProfiler } from '@ronnage/sim';
import type { ServerMetrics } from '../metrics';

/**
 * Sim timing hook of a zone room (M2.md §6.1, M3.md §6): times A* searches
 * (`movement.path_search`) into `ronnage_path_search_duration_ms{zone}` and AI think passes
 * (`ai.think`) into `ronnage_ai_tick_duration_ms{zone}`. Every other section runs untimed. `fn` is
 * called exactly once and its result (or error) passes through unchanged, so the simulation
 * behaves the same with or without the profiler. Sections may nest (searches inside `ai.think`).
 */
export function createZoneProfiler(
  metrics: Pick<ServerMetrics, 'pathSearchDuration' | 'aiTickDuration'>,
  zoneId: string,
  now: () => number = () => performance.now(),
): SimProfiler {
  const histograms: ReadonlyMap<string, ServerMetrics['pathSearchDuration']> = new Map([
    [PATH_SEARCH_SECTION, metrics.pathSearchDuration],
    [AI_THINK_SECTION, metrics.aiTickDuration],
  ]);
  return {
    measure<T>(section: string, fn: () => T): T {
      const histogram = histograms.get(section);
      if (!histogram) return fn();
      const started = now();
      try {
        return fn();
      } finally {
        histogram.observe({ zone: zoneId }, now() - started);
      }
    },
  };
}
