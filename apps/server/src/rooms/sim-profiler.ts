import {
  AI_THINK_SECTION,
  PATH_SEARCH_SECTION,
  ROUTE_SEARCH_SECTION,
  type SimProfiler,
} from '@ronnage/sim';
import type { ServerMetrics } from '../metrics';

/** The room's profiler: also sums up the search time of a tick (M4.15). */
export interface ZoneProfiler extends SimProfiler {
  takeSearchMs(): number;
}

/**
 * Sim timing hook of a zone room (M2.md §6.1, M3.md §6): times A* searches
 * (`movement.path_search`) into `ronnage_path_search_duration_ms{zone}` and AI think passes
 * (`ai.think`) into `ronnage_ai_tick_duration_ms{zone}`. Every other section runs untimed. `fn` is
 * called exactly once and its result (or error) passes through unchanged, so the simulation
 * behaves the same with or without the profiler. Sections may nest (searches inside `ai.think`).
 * M4.15: coarse route searches (`movement.route_search`) go into `ronnage_route_search_duration_ms`;
 * `takeSearchMs` returns the time of all searches since its last call (the room observes it per tick).
 */
export function createZoneProfiler(
  metrics: Pick<ServerMetrics, 'pathSearchDuration' | 'aiTickDuration' | 'comfort'>,
  zoneId: string,
  now: () => number = () => performance.now(),
): ZoneProfiler {
  const histograms: ReadonlyMap<string, ServerMetrics['pathSearchDuration']> = new Map([
    [PATH_SEARCH_SECTION, metrics.pathSearchDuration],
    [AI_THINK_SECTION, metrics.aiTickDuration],
    [ROUTE_SEARCH_SECTION, metrics.comfort.routeSearchDuration],
  ]);
  let searchMs = 0;
  return {
    measure<T>(section: string, fn: () => T): T {
      const histogram = histograms.get(section);
      if (!histogram) return fn();
      const started = now();
      try {
        return fn();
      } finally {
        const ms = now() - started;
        histogram.observe({ zone: zoneId }, ms);
        if (section !== AI_THINK_SECTION) searchMs += ms;
      }
    },
    takeSearchMs() {
      const ms = searchMs;
      searchMs = 0;
      return ms;
    },
  };
}
