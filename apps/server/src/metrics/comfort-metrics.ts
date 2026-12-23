/**
 * M4.15 (docs/milestones/M4.15.md §6.1, §7.1): metrics of long walks (ADR 0048) and of the staff
 * test mode. Own file, hooked into `ServerMetrics.comfort` with one line (merge with the parallel
 * milestones). Label values are fixed enums or the zone id, never player data.
 */
import { Counter, Gauge, Histogram, type Registry } from '@prometheus-io/client';

export interface ComfortMetrics {
  /** Wall time of one coarse route search (sim profiler section `movement.route_search`). */
  readonly routeSearchDuration: Histogram<'zone'>;
  /** Wall time of ALL path and route searches of one server tick (0 ms ticks included). */
  readonly searchTickDuration: Histogram<'zone'>;
  /** Estimated length of the long walks that started (m). */
  readonly routeLength: Histogram<'zone'>;
  /** Long walks given up by the server; reason: combat | interrupted */
  readonly routesEnded: Counter<'reason'>;
  /** Characters with the staff test mode on; switch: speed | health | one_hit */
  readonly superActive: Gauge<'switch'>;
  /** Mobs killed by a character with the one-hit switch on (they give XP and loot as usual). */
  readonly superKills: Counter;
  /** M4.16: walks into the range of a skill; end: used | cancelled | refused */
  readonly skillApproaches: Counter<'end'>;
  /** M4.16: `/api/settings`; method: get | put; result: ok | invalid_request | rate_limited | error */
  readonly accountSettings: Counter<'method' | 'result'>;
}

export const SUPER_SWITCH_LABELS = ['speed', 'health', 'one_hit'] as const;

const ROUTE_SEARCH_BUCKETS_MS = [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 25];
const SEARCH_TICK_BUCKETS_MS = [0.1, 0.25, 0.5, 1, 2, 3, 5, 10, 25, 50];
/** One exact path covers about 110 m; the zone is 1024 m wide. */
const ROUTE_LENGTH_BUCKETS_M = [100, 200, 400, 600, 800, 1000, 1500, 2000, 3000, 4000];

export function createComfortMetrics(registers: Registry[]): ComfortMetrics {
  const metrics: ComfortMetrics = {
    routeSearchDuration: new Histogram({
      name: 'ronnage_route_search_duration_ms',
      help: 'Duration of one coarse route search of a long walk in milliseconds (M4.15)',
      labelNames: ['zone'],
      buckets: ROUTE_SEARCH_BUCKETS_MS,
      registers,
    }),
    searchTickDuration: new Histogram({
      name: 'ronnage_path_search_tick_ms',
      help: 'Total duration of all path and route searches of one tick in milliseconds (M4.15)',
      labelNames: ['zone'],
      buckets: SEARCH_TICK_BUCKETS_MS,
      registers,
    }),
    routeLength: new Histogram({
      name: 'ronnage_route_length_m',
      help: 'Estimated length of started long walks in metres (M4.15)',
      labelNames: ['zone'],
      buckets: ROUTE_LENGTH_BUCKETS_M,
      registers,
    }),
    routesEnded: new Counter({
      name: 'ronnage_routes_ended_total',
      help: 'Long walks given up by the server by reason: combat or interrupted (M4.15)',
      labelNames: ['reason'],
      registers,
    }),
    superActive: new Gauge({
      name: 'ronnage_super_mode_active',
      help: 'Characters with a switch of the staff test mode on: speed, health, one_hit (M4.15)',
      labelNames: ['switch'],
      registers,
    }),
    superKills: new Counter({
      name: 'ronnage_super_kills_total',
      help: 'Mobs killed by a character in the staff one-hit mode (M4.15)',
      registers,
    }),
    skillApproaches: new Counter({
      name: 'ronnage_skill_approaches_total',
      help: 'Ended walks into the range of a skill by end: used, cancelled, refused (M4.16)',
      labelNames: ['end'],
      registers,
    }),
    accountSettings: new Counter({
      name: 'ronnage_account_settings_total',
      help: 'Requests for the settings of an account by method and result (M4.16)',
      labelNames: ['method', 'result'],
      registers,
    }),
  };
  for (const label of SUPER_SWITCH_LABELS) metrics.superActive.set({ switch: label }, 0);
  return metrics;
}
