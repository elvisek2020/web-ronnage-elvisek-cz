/**
 * In-memory TelemetryHeatRepository (P1.2, docs/milestones/P1.2.md §4.3) with the Drizzle
 * semantics, for unit, CLI and room tests: upsert sums samples per (zone, hour, cell), all rows of
 * one call or none (validation runs before anything is stored), `totals` with the same order as the
 * SQL, `deleteOlderThan` by bucket start. `failNext(error)` makes the next `addSamples` reject once.
 */
import type { HeatCellSample, HeatCellTotal, TelemetryHeatRepository } from '../telemetry/types';
import { aggregateHeatSamples, compareHeatTotals, heatKey } from './telemetry';

export interface MemoryTelemetryHeatRepository extends TelemetryHeatRepository {
  /** Test helper: every stored row (aggregated per primary key). */
  all(): HeatCellSample[];
  /** Test hook: the next `addSamples` rejects with this error (once). */
  failNext(error: Error): void;
}

const copy = (row: HeatCellSample): HeatCellSample => ({
  ...row,
  bucketStart: new Date(row.bucketStart),
});

export function createMemoryTelemetryHeatRepository(): MemoryTelemetryHeatRepository {
  /** Insertion order of first appearance. */
  const rows = new Map<string, HeatCellSample>();
  let pendingFailure: Error | null = null;

  return {
    addSamples(input) {
      if (pendingFailure !== null) {
        const error = pendingFailure;
        pendingFailure = null;
        return Promise.reject(error);
      }
      if (input.length === 0) return Promise.resolve();
      let aggregated: HeatCellSample[];
      try {
        aggregated = aggregateHeatSamples(input);
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error(String(error)));
      }
      for (const row of aggregated) {
        const key = heatKey(row);
        const existing = rows.get(key);
        rows.set(
          key,
          existing === undefined ? row : { ...existing, samples: existing.samples + row.samples },
        );
      }
      return Promise.resolve();
    },

    deleteOlderThan(cutoff) {
      let deleted = 0;
      for (const [key, row] of rows) {
        if (row.bucketStart.getTime() < cutoff.getTime()) {
          rows.delete(key);
          deleted++;
        }
      }
      return Promise.resolve(deleted);
    },

    totals(query) {
      const since = query.since.getTime();
      const until = query.until.getTime();
      const sums = new Map<string, HeatCellTotal>();
      for (const row of rows.values()) {
        const at = row.bucketStart.getTime();
        if (at < since || at >= until) continue;
        if (query.zoneId !== undefined && row.zoneId !== query.zoneId) continue;
        const key = `${row.zoneId}\u0000${row.cellX}\u0000${row.cellZ}`;
        const existing = sums.get(key);
        sums.set(key, {
          zoneId: row.zoneId,
          cellX: row.cellX,
          cellZ: row.cellZ,
          samples: (existing?.samples ?? 0) + row.samples,
        });
      }
      return Promise.resolve([...sums.values()].sort(compareHeatTotals));
    },

    stats() {
      let oldest: number | null = null;
      let newest: number | null = null;
      for (const row of rows.values()) {
        const at = row.bucketStart.getTime();
        oldest = oldest === null ? at : Math.min(oldest, at);
        newest = newest === null ? at : Math.max(newest, at);
      }
      return Promise.resolve({
        oldest: oldest === null ? null : new Date(oldest),
        newest: newest === null ? null : new Date(newest),
        rows: rows.size,
      });
    },

    all: () => [...rows.values()].map(copy),

    failNext(error) {
      pendingFailure = error;
    },
  };
}
