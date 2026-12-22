/**
 * P1.2 server telemetry (ADR 0026, docs/milestones/P1.2.md §5.3–§5.4): contracts shared by the
 * zone room (rooms/zone-telemetry.ts), the HTTP funnel increments, the heat map repository
 * (persistence/telemetry.ts, memory-telemetry.ts), housekeeping and the CLI (cli/telemetry*.ts).
 *
 * Pseudonymous by construction: no metric label and no `telemetry_heat` column ever holds an
 * account id, character id, name or IP. Label values are fixed enums or content ids (areas).
 */

/** Edge of one heat map cell in metres (cell = floor(x / 8), floor(z / 8)). */
export const TELEMETRY_HEAT_CELL_M = 8;

/** Steps of `ronnage_newcomer_funnel_total{step}` in funnel order. */
export const NEWCOMER_FUNNEL_STEPS = [
  'account_created',
  'email_verified',
  'character_created',
  'first_kill',
  'level_2',
  'level_5',
] as const;
export type NewcomerFunnelStep = (typeof NEWCOMER_FUNNEL_STEPS)[number];

/** Funnel steps reached by levelling up: level 2 → `level_2`, level 5 → `level_5`. */
export const FUNNEL_LEVEL_STEPS: ReadonlyArray<{ level: number; step: NewcomerFunnelStep }> = [
  { level: 2, step: 'level_2' },
  { level: 5, step: 'level_5' },
];

/** M4.9: the highest level of `FUNNEL_LEVEL_STEPS` (above it a character can reach no funnel step). */
export const LAST_FUNNEL_LEVEL = Math.max(...FUNNEL_LEVEL_STEPS.map((s) => s.level));

/** `ronnage_player_deaths_total{cause}`: killed by a mob, or anything else (player, environment). */
export const DEATH_CAUSES = ['mob', 'other'] as const;
export type DeathCause = (typeof DEATH_CAUSES)[number];

/** Width of a `ronnage_level_ups_by_band_total{band}` band (2-5, 6-10, 11-15, 16-20). */
export const LEVEL_BAND_SIZE = 5;

/** Area label for a player outside every content area of the zone. */
export const NO_AREA_LABEL = 'none';

/** One aggregated heat map row to add (upsert: `samples = samples + excluded.samples`). */
export interface HeatCellSample {
  readonly zoneId: string;
  /** Start of the UTC hour (minutes, seconds and ms zero). */
  readonly bucketStart: Date;
  readonly cellX: number;
  readonly cellZ: number;
  /** > 0. */
  readonly samples: number;
}

/** Sum of samples of one cell over a time range (CLI `telemetry heat`). */
export interface HeatCellTotal {
  readonly zoneId: string;
  readonly cellX: number;
  readonly cellZ: number;
  readonly samples: number;
}

export interface HeatQuery {
  /** Omitted = every zone. */
  readonly zoneId?: string;
  /** Inclusive lower bound of `bucket_start`. */
  readonly since: Date;
  /** Exclusive upper bound of `bucket_start`. */
  readonly until: Date;
}

/**
 * `telemetry_heat` storage (§4.3). Drizzle: `createTelemetryHeatRepository(db)`; memory:
 * `createMemoryTelemetryHeatRepository()`.
 */
export interface TelemetryHeatRepository {
  /**
   * Upserts the rows in one statement (or one transaction of batches ≤ 1000 rows): insert, on
   * conflict of the primary key add `samples`. Empty input = no query.
   */
  addSamples(rows: readonly HeatCellSample[]): Promise<void>;
  /** Deletes rows with `bucket_start < cutoff`; returns the count (housekeeping). */
  deleteOlderThan(cutoff: Date): Promise<number>;
  /** Totals per (zone, cell) over the range, ordered by samples desc, then zone, cellZ, cellX. */
  totals(query: HeatQuery): Promise<HeatCellTotal[]>;
  /** Oldest and newest `bucket_start` and the row count (CLI `telemetry stats`). */
  stats(): Promise<{ oldest: Date | null; newest: Date | null; rows: number }>;
}

/** Runtime settings of the zone telemetry (config TELEMETRY_*). */
export interface TelemetrySettings {
  /** TELEMETRY_ENABLED; false = no sampling, no heat map, no event metrics from the room. */
  readonly enabled: boolean;
  /** TELEMETRY_SAMPLE_INTERVAL_S × 1000. */
  readonly sampleIntervalMs: number;
  /** TELEMETRY_HEAT_FLUSH_INTERVAL_S × 1000. */
  readonly heatFlushIntervalMs: number;
}
