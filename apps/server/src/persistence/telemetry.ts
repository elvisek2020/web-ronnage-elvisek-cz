/**
 * Drizzle implementation of TelemetryHeatRepository (P1.2, docs/milestones/P1.2.md §4.3, ADR 0026).
 * Semantics are documented on the interface in telemetry/types.ts.
 *
 * `addSamples` first sums rows with the same primary key (Postgres refuses to touch one row twice
 * in a single `INSERT … ON CONFLICT DO UPDATE`), then upserts in batches of `HEAT_UPSERT_BATCH`
 * rows inside one transaction (all or nothing: a failed flush is merged back by the caller).
 */
import { and, asc, count, desc, eq, gte, lt, max, min, sql } from 'drizzle-orm';
import type { HeatCellSample, HeatCellTotal, TelemetryHeatRepository } from '../telemetry/types';
import type { Db } from './db';
import { telemetryHeat } from './schema';

/** Rows per upsert statement in `addSamples`. */
export const HEAT_UPSERT_BATCH = 1000;

/** Range of a `smallint` cell index (the column type). */
const SMALLINT_MIN = -32_768;
const SMALLINT_MAX = 32_767;

/** Key of a heat row: zone, hour bucket (epoch ms) and cell. */
export function heatKey(row: Pick<HeatCellSample, 'zoneId' | 'bucketStart' | 'cellX' | 'cellZ'>) {
  return `${row.zoneId}\u0000${row.bucketStart.getTime()}\u0000${row.cellX}\u0000${row.cellZ}`;
}

/**
 * Validates the rows (positive integer samples, integer smallint cells, valid bucket date) and sums
 * duplicate keys, keeping the first occurrence's order. Throws RangeError on an invalid row (a
 * programming error of the caller; the database would reject it too).
 */
export function aggregateHeatSamples(rows: readonly HeatCellSample[]): HeatCellSample[] {
  const byKey = new Map<string, HeatCellSample>();
  for (const row of rows) {
    if (!Number.isSafeInteger(row.samples) || row.samples <= 0) {
      throw new RangeError(`heat samples must be a positive integer, got ${row.samples}`);
    }
    for (const cell of [row.cellX, row.cellZ]) {
      if (!Number.isInteger(cell) || cell < SMALLINT_MIN || cell > SMALLINT_MAX) {
        throw new RangeError(`heat cell must be a smallint, got ${cell}`);
      }
    }
    if (!Number.isFinite(row.bucketStart.getTime())) {
      throw new RangeError('heat bucket start must be a valid date');
    }
    const key = heatKey(row);
    const existing = byKey.get(key);
    byKey.set(
      key,
      existing === undefined
        ? { ...row, bucketStart: new Date(row.bucketStart) }
        : { ...existing, samples: existing.samples + row.samples },
    );
  }
  return [...byKey.values()];
}

/** Total order of `totals`: samples desc, then zone (byte order), cellZ, cellX ascending. */
export function compareHeatTotals(a: HeatCellTotal, b: HeatCellTotal): number {
  if (a.samples !== b.samples) return b.samples - a.samples;
  if (a.zoneId !== b.zoneId) return a.zoneId < b.zoneId ? -1 : 1;
  if (a.cellZ !== b.cellZ) return a.cellZ - b.cellZ;
  return a.cellX - b.cellX;
}

/** A timestamp of an aggregate: node-postgres may return timestamptz aggregates as strings. */
function toDate(value: unknown): Date | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value;
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

export function createTelemetryHeatRepository(db: Db): TelemetryHeatRepository {
  return {
    async addSamples(rows) {
      if (rows.length === 0) return;
      const aggregated = aggregateHeatSamples(rows);
      await db.transaction(async (tx) => {
        for (let start = 0; start < aggregated.length; start += HEAT_UPSERT_BATCH) {
          const batch = aggregated.slice(start, start + HEAT_UPSERT_BATCH);
          await tx
            .insert(telemetryHeat)
            .values(
              batch.map((row) => ({
                zoneId: row.zoneId,
                bucketStart: row.bucketStart,
                cellX: row.cellX,
                cellZ: row.cellZ,
                samples: row.samples,
              })),
            )
            .onConflictDoUpdate({
              target: [
                telemetryHeat.zoneId,
                telemetryHeat.bucketStart,
                telemetryHeat.cellX,
                telemetryHeat.cellZ,
              ],
              set: { samples: sql`${telemetryHeat.samples} + excluded.samples` },
            });
        }
      });
    },

    async deleteOlderThan(cutoff) {
      const result = await db.delete(telemetryHeat).where(lt(telemetryHeat.bucketStart, cutoff));
      return result.rowCount ?? 0;
    },

    async totals(query) {
      const total = sql<string>`sum(${telemetryHeat.samples})`;
      const rows = await db
        .select({
          zoneId: telemetryHeat.zoneId,
          cellX: telemetryHeat.cellX,
          cellZ: telemetryHeat.cellZ,
          samples: total,
        })
        .from(telemetryHeat)
        .where(
          and(
            gte(telemetryHeat.bucketStart, query.since),
            lt(telemetryHeat.bucketStart, query.until),
            query.zoneId === undefined ? undefined : eq(telemetryHeat.zoneId, query.zoneId),
          ),
        )
        .groupBy(telemetryHeat.zoneId, telemetryHeat.cellX, telemetryHeat.cellZ)
        .orderBy(
          desc(total),
          // Byte order, so the memory repository (JS string comparison) sorts identically.
          sql`${telemetryHeat.zoneId} collate "C"`,
          asc(telemetryHeat.cellZ),
          asc(telemetryHeat.cellX),
        );
      return rows.map((row) => ({
        zoneId: row.zoneId,
        cellX: row.cellX,
        cellZ: row.cellZ,
        samples: Number(row.samples),
      }));
    },

    async stats() {
      const [row] = await db
        .select({
          oldest: min(telemetryHeat.bucketStart),
          newest: max(telemetryHeat.bucketStart),
          rows: count(),
        })
        .from(telemetryHeat);
      return {
        oldest: toDate(row?.oldest),
        newest: toDate(row?.newest),
        rows: Number(row?.rows ?? 0),
      };
    },
  };
}
