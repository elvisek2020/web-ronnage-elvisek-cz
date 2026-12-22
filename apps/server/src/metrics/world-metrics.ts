/**
 * M6.2 "Větší svět" (docs/milestones/M6.2.md §6.6, ADR 0040): metrics of waystones, discoveries,
 * respawn points, mob dormancy and the windowed A*. Own file, hooked into `ServerMetrics.world`
 * with one line each (merge with the parallel milestones). Label values are fixed enums or content
 * ids, never player data.
 */
import { Counter, Gauge, Histogram, type Registry } from '@prometheus-io/client';

export interface WorldMetrics {
  /** First discoveries of characters; kind: waystone | landmark */
  readonly discoveries: Counter<'kind'>;
  /** Waystone jumps; result: arrived | interrupted | rejected */
  readonly waystoneTravels: Counter<'result'>;
  /** Refused `waystone_travel`; reason: TRAVEL_REJECT_REASONS */
  readonly waystoneRejects: Counter<'reason'>;
  /** Respawns moved to a respawn point; point: respawn point id of the zone content */
  readonly respawnPoints: Counter<'point'>;
  /** Living mobs whose last AI think was skipped (`balance.ai.dormancy`). */
  readonly mobsDormant: Gauge<'zone'>;
  /** Cells of the A* search window of each path search (windowed A*, M6.2 §7.1). */
  readonly pathWindowCells: Histogram<'zone'>;
  /** Discovery rows that failed to persist and wait for a retry on the next autosave. */
  readonly discoveryWriteFailures: Counter;
}

/**
 * Window cells: a 0,5 m grid window of side 2r + 1, r = ceil(maxCost / 1000) + 1. Short AI paths
 * (wander) stay under 10 k cells, the 160 m walk limit gives ~500 k, the 200 m detour ~780 k.
 */
const PATH_WINDOW_BUCKETS = [1_000, 5_000, 20_000, 50_000, 100_000, 250_000, 500_000, 800_000];

export function createWorldMetrics(registers: Registry[]): WorldMetrics {
  return {
    discoveries: new Counter({
      name: 'ronnage_discoveries_total',
      help: 'First discoveries of waystones and landmark areas by kind (M6.2)',
      labelNames: ['kind'],
      registers,
    }),
    waystoneTravels: new Counter({
      name: 'ronnage_waystone_travels_total',
      help: 'Waystone jumps by result: arrived, interrupted or rejected (M6.2)',
      labelNames: ['result'],
      registers,
    }),
    waystoneRejects: new Counter({
      name: 'ronnage_waystone_rejects_total',
      help: 'Refused waystone_travel requests by reason (M6.2)',
      labelNames: ['reason'],
      registers,
    }),
    respawnPoints: new Counter({
      name: 'ronnage_respawn_points_total',
      help: 'Respawns moved to a respawn point by point id (M6.2)',
      labelNames: ['point'],
      registers,
    }),
    mobsDormant: new Gauge({
      name: 'ronnage_mobs_dormant',
      help: 'Living mobs of a zone whose AI sleeps far from players (M6.2)',
      labelNames: ['zone'],
      registers,
    }),
    pathWindowCells: new Histogram({
      name: 'ronnage_path_window_cells',
      help: 'Cells of the windowed A* search area per path search (M6.2)',
      labelNames: ['zone'],
      buckets: PATH_WINDOW_BUCKETS,
      registers,
    }),
    discoveryWriteFailures: new Counter({
      name: 'ronnage_discovery_write_failures_total',
      help: 'Failed character_discovery inserts (retried on the next autosave) (M6.2)',
      registers,
    }),
  };
}
