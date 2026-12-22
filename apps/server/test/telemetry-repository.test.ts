/**
 * P1.2 (docs/milestones/P1.2.md §4.3, §13.1): the in-memory TelemetryHeatRepository against the
 * shared contract cases (telemetry.db.test.ts runs them against PostgreSQL), the memory-only hooks
 * and the pure helpers of persistence/telemetry.ts.
 */
import { describe, expect, it } from 'vitest';
import { createMemoryTelemetryHeatRepository } from '../src/persistence/memory-telemetry';
import { aggregateHeatSamples, compareHeatTotals } from '../src/persistence/telemetry';
import { bucket, describeTelemetryHeatRepository, sample } from './telemetry-repository-cases';

describeTelemetryHeatRepository('memory TelemetryHeatRepository', () =>
  Promise.resolve({ repo: createMemoryTelemetryHeatRepository(), isolated: true }),
);

describe('memory TelemetryHeatRepository test hooks', () => {
  it('all() returns the aggregated rows as copies', async () => {
    const repo = createMemoryTelemetryHeatRepository();
    const hour = bucket(2026, 3);
    await repo.addSamples([sample('zone.a', hour, 1, 2, 2), sample('zone.a', hour, 1, 2, 3)]);
    const rows = repo.all();
    expect(rows).toEqual([sample('zone.a', hour, 1, 2, 5)]);
    rows[0]?.bucketStart.setTime(0);
    expect(repo.all()[0]?.bucketStart).toEqual(hour);
  });

  it('failNext rejects the next addSamples once and stores nothing', async () => {
    const repo = createMemoryTelemetryHeatRepository();
    repo.failNext(new Error('db down'));
    await expect(repo.addSamples([sample('zone.a', bucket(2026), 0, 0)])).rejects.toThrow(
      'db down',
    );
    expect(repo.all()).toEqual([]);
    await repo.addSamples([sample('zone.a', bucket(2026), 0, 0)]);
    expect(repo.all()).toHaveLength(1);
  });
});

describe('heat helpers', () => {
  it('aggregateHeatSamples sums duplicate keys in first-seen order and copies dates', () => {
    const hour = bucket(2026, 1);
    const input = [
      sample('zone.a', hour, 1, 1, 1),
      sample('zone.b', hour, 1, 1, 2),
      sample('zone.a', new Date(hour), 1, 1, 3),
    ];
    const result = aggregateHeatSamples(input);
    expect(result).toEqual([sample('zone.a', hour, 1, 1, 4), sample('zone.b', hour, 1, 1, 2)]);
    expect(result[0]?.bucketStart).not.toBe(hour);
  });

  it('aggregateHeatSamples rejects non-positive samples, fractional or huge cells, bad dates', () => {
    const hour = bucket(2026);
    expect(() => aggregateHeatSamples([sample('z', hour, 0, 0, 0)])).toThrow(RangeError);
    expect(() => aggregateHeatSamples([sample('z', hour, 0, 0, 1.5)])).toThrow(RangeError);
    expect(() => aggregateHeatSamples([sample('z', hour, 1.5, 0)])).toThrow(RangeError);
    expect(() => aggregateHeatSamples([sample('z', hour, 0, -40_000)])).toThrow(RangeError);
    expect(() => aggregateHeatSamples([sample('z', new Date(Number.NaN), 0, 0)])).toThrow(
      RangeError,
    );
  });

  it('compareHeatTotals orders by samples desc, zone, cellZ, cellX', () => {
    const cells = [
      { zoneId: 'b', cellX: 0, cellZ: 0, samples: 1 },
      { zoneId: 'a', cellX: 1, cellZ: 0, samples: 1 },
      { zoneId: 'a', cellX: 0, cellZ: 1, samples: 1 },
      { zoneId: 'a', cellX: 0, cellZ: 0, samples: 1 },
      { zoneId: 'c', cellX: 9, cellZ: 9, samples: 7 },
    ];
    expect(
      [...cells].sort(compareHeatTotals).map((c) => `${c.zoneId}${c.cellX}${c.cellZ}`),
    ).toEqual(['c99', 'a00', 'a10', 'a01', 'b00']);
  });
});
