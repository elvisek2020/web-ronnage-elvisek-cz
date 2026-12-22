/**
 * P1.2 (docs/milestones/P1.2.md §4.3, §13.1): contract cases of `TelemetryHeatRepository`, shared
 * by the memory repository (telemetry-repository.test.ts) and the Drizzle one on PostgreSQL
 * (telemetry.db.test.ts). Not a test file itself. When a case and the documentation in
 * src/telemetry/types.ts disagree, the documentation wins.
 *
 * Every case uses its own random zone id (`zone.case_<hex>`) and hour buckets far from real data
 * (1961–1975, 2190–2200), so the cases also run against a database shared with real rows and
 * earlier runs; the DB test deletes `zone.case_%` rows afterwards.
 */
import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { HeatCellSample, TelemetryHeatRepository } from '../src/telemetry/types';
import { HEAT_UPSERT_BATCH } from '../src/persistence/telemetry';

const HOUR_MS = 3600 * 1000;

/** Start of an hour bucket in the year `year` (Jan 1st, `hour` UTC). */
export function bucket(year: number, hour = 0): Date {
  return new Date(Date.UTC(year, 0, 1, hour));
}

/** A zone id no other case or real zone uses. */
export function caseZone(): string {
  return `zone.case_${randomBytes(6).toString('hex')}`;
}

export function sample(
  zoneId: string,
  bucketStart: Date,
  cellX: number,
  cellZ: number,
  samples = 1,
): HeatCellSample {
  return { zoneId, bucketStart, cellX, cellZ, samples };
}

export interface TelemetryCaseEnv {
  readonly repo: TelemetryHeatRepository;
  /** True when the store holds only this case's rows (memory): stats are compared exactly. */
  readonly isolated: boolean;
}

export function describeTelemetryHeatRepository(
  name: string,
  setup: () => Promise<TelemetryCaseEnv>,
): void {
  describe(name, () => {
    it('addSamples with no rows is a no-op', async () => {
      const { repo } = await setup();
      const zone = caseZone();
      await repo.addSamples([]);
      const range = { zoneId: zone, since: bucket(1960), until: bucket(2300) };
      expect(await repo.totals(range)).toEqual([]);
    });

    it('upserts add to existing rows, duplicate keys in one call are summed', async () => {
      const { repo } = await setup();
      const zone = caseZone();
      const hour = bucket(1970, 5);
      await repo.addSamples([sample(zone, hour, 3, 4, 2), sample(zone, hour, 3, 4, 5)]);
      await repo.addSamples([sample(zone, hour, 3, 4, 1), sample(zone, hour, 9, 9, 1)]);
      const totals = await repo.totals({ zoneId: zone, since: hour, until: bucket(1971) });
      expect(totals).toEqual([
        { zoneId: zone, cellX: 3, cellZ: 4, samples: 8 },
        { zoneId: zone, cellX: 9, cellZ: 9, samples: 1 },
      ]);
    });

    it('handles more rows than one upsert batch (with duplicates across batches)', async () => {
      const { repo } = await setup();
      const zone = caseZone();
      const hour = bucket(1972, 1);
      const rows: HeatCellSample[] = [];
      const side = 50; // 2500 distinct cells > HEAT_UPSERT_BATCH
      for (let x = 0; x < side; x++) {
        for (let z = 0; z < side; z++) rows.push(sample(zone, hour, x, z, 1));
      }
      expect(rows.length).toBeGreaterThan(HEAT_UPSERT_BATCH * 2);
      // The first and the last cell again at the end: their key also lives in an earlier batch.
      rows.push(sample(zone, hour, 0, 0, 4), sample(zone, hour, side - 1, side - 1, 2));
      await repo.addSamples(rows);
      const totals = await repo.totals({ zoneId: zone, since: hour, until: bucket(1973) });
      expect(totals).toHaveLength(side * side);
      expect(totals[0]).toEqual({ zoneId: zone, cellX: 0, cellZ: 0, samples: 5 });
      expect(totals[1]).toEqual({ zoneId: zone, cellX: side - 1, cellZ: side - 1, samples: 3 });
      expect(totals.reduce((sum, cell) => sum + cell.samples, 0)).toBe(side * side + 6);
    });

    it('totals sum over hours, filter by zone and half-open range, order by samples desc', async () => {
      const { repo } = await setup();
      const zoneA = caseZone();
      const zoneB = caseZone();
      const [first, second] = [zoneA, zoneB].sort();
      if (first === undefined || second === undefined) throw new Error('zones');
      const h0 = bucket(1974, 0);
      const h1 = new Date(h0.getTime() + HOUR_MS);
      const h2 = new Date(h0.getTime() + 2 * HOUR_MS);
      await repo.addSamples([
        sample(first, h0, 1, 1, 2),
        sample(first, h1, 1, 1, 2), // cell (1,1) = 4 over h0..h1
        sample(first, h0, 2, 0, 4), // tie with (1,1): smaller cellZ first
        sample(first, h0, 0, 1, 4), // tie, same z as (1,1): smaller cellX first
        sample(second, h0, 0, 0, 4), // tie, other zone: after every `first` cell of equal count
        sample(second, h1, 5, 5, 9),
        sample(first, h2, 7, 7, 100), // outside [h0, h2)
      ]);
      const all = await repo.totals({ since: h0, until: h2 });
      const mine = all.filter((cell) => cell.zoneId === first || cell.zoneId === second);
      expect(mine).toEqual([
        { zoneId: second, cellX: 5, cellZ: 5, samples: 9 },
        { zoneId: first, cellX: 2, cellZ: 0, samples: 4 },
        { zoneId: first, cellX: 0, cellZ: 1, samples: 4 },
        { zoneId: first, cellX: 1, cellZ: 1, samples: 4 },
        { zoneId: second, cellX: 0, cellZ: 0, samples: 4 },
      ]);
      expect(await repo.totals({ zoneId: first, since: h1, until: h2 })).toEqual([
        { zoneId: first, cellX: 1, cellZ: 1, samples: 2 },
      ]);
      expect(await repo.totals({ zoneId: first, since: h2, until: bucket(1975) })).toEqual([
        { zoneId: first, cellX: 7, cellZ: 7, samples: 100 },
      ]);
    });

    it('deleteOlderThan removes rows with bucket_start before the cutoff and counts them', async () => {
      const { repo } = await setup();
      const zone = caseZone();
      await repo.addSamples([
        sample(zone, bucket(1961, 0), 0, 0),
        sample(zone, bucket(1961, 1), 1, 0),
        sample(zone, bucket(1962, 0), 2, 0),
      ]);
      expect(await repo.deleteOlderThan(bucket(1961, 1))).toBe(1);
      expect(await repo.deleteOlderThan(bucket(1961, 1))).toBe(0);
      const left = await repo.totals({ zoneId: zone, since: bucket(1960), until: bucket(1963) });
      expect(left.map((cell) => cell.cellX).sort()).toEqual([1, 2]);
      expect(await repo.deleteOlderThan(bucket(1962, 1))).toBe(2);
      expect(await repo.totals({ zoneId: zone, since: bucket(1960), until: bucket(1963) })).toEqual(
        [],
      );
    });

    it('stats report the row count and the oldest and newest bucket', async () => {
      const { repo, isolated } = await setup();
      const zone = caseZone();
      const before = await repo.stats();
      if (isolated) expect(before).toEqual({ oldest: null, newest: null, rows: 0 });
      await repo.addSamples([
        sample(zone, bucket(1963, 2), 0, 0),
        sample(zone, bucket(2199, 3), 0, 0),
        sample(zone, bucket(2199, 3), 0, 0), // same key: one row
      ]);
      const after = await repo.stats();
      expect(after.rows - before.rows).toBe(2);
      if (isolated) {
        expect(after).toEqual({ oldest: bucket(1963, 2), newest: bucket(2199, 3), rows: 2 });
      } else {
        expect(after.oldest?.getTime()).toBeLessThanOrEqual(bucket(1963, 2).getTime());
        expect(after.newest?.getTime()).toBeGreaterThanOrEqual(bucket(2199, 3).getTime());
      }
    });

    it('rejects invalid rows before storing anything', async () => {
      const { repo } = await setup();
      const zone = caseZone();
      const hour = bucket(1965);
      await expect(
        repo.addSamples([sample(zone, hour, 0, 0, 1), sample(zone, hour, 1, 0, 0)]),
      ).rejects.toThrow(RangeError);
      await expect(repo.addSamples([sample(zone, hour, 0.5, 0, 1)])).rejects.toThrow(RangeError);
      await expect(repo.addSamples([sample(zone, hour, 40_000, 0, 1)])).rejects.toThrow(RangeError);
      expect(await repo.totals({ zoneId: zone, since: bucket(1960), until: bucket(1970) })).toEqual(
        [],
      );
    });
  });
}
