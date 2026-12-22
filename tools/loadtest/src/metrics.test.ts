import { describe, expect, it } from 'vitest';
import {
  histogramDelta,
  histogramQuantile,
  parseGauge,
  parseHistogram,
  RSS_GAUGE,
  TICK_HISTOGRAM,
} from './metrics';

const exposition = (counts: [string, number][], zoneCounts?: [string, number][]) =>
  [
    '# HELP ronnage_tick_duration_ms Duration of one simulation tick',
    '# TYPE ronnage_tick_duration_ms histogram',
    ...counts.map(
      ([le, n]) => `ronnage_tick_duration_ms_bucket{le="${le}",zone="zone.greenhollow"} ${n}`,
    ),
    ...(zoneCounts ?? []).map(
      ([le, n]) => `ronnage_tick_duration_ms_bucket{zone="zone.other",le="${le}"} ${n}`,
    ),
    `ronnage_tick_duration_ms_sum{zone="zone.greenhollow"} 123.4`,
    `ronnage_tick_duration_ms_count{zone="zone.greenhollow"} ${counts.at(-1)?.[1] ?? 0}`,
    'ronnage_tick_duration_ms_bucket_fake{le="1"} 999',
    'ronnage_path_search_duration_ms_bucket{le="1",zone="zone.greenhollow"} 5',
  ].join('\n');

describe('parseHistogram', () => {
  it('reads the buckets and sums label sets', () => {
    const text = exposition(
      [
        ['1', 10],
        ['5', 90],
        ['+Inf', 100],
      ],
      [
        ['1', 1],
        ['5', 1],
        ['+Inf', 2],
      ],
    );
    expect(parseHistogram(text, TICK_HISTOGRAM)).toEqual({
      bounds: [1, 5, Number.POSITIVE_INFINITY],
      counts: [11, 91, 102],
    });
  });

  it('returns null without the histogram', () => {
    expect(parseHistogram('# nothing\nup 1', TICK_HISTOGRAM)).toBeNull();
  });
});

describe('histogramDelta + histogramQuantile', () => {
  const start = parseHistogram(
    exposition([
      ['1', 100],
      ['5', 100],
      ['10', 100],
      ['+Inf', 100],
    ]),
    TICK_HISTOGRAM,
  );
  const end = parseHistogram(
    exposition([
      ['1', 150],
      ['5', 190],
      ['10', 200],
      ['+Inf', 200],
    ]),
    TICK_HISTOGRAM,
  );

  it('subtracts the start snapshot', () => {
    expect(end).not.toBeNull();
    expect(histogramDelta(start, end!).counts).toEqual([50, 90, 100, 100]);
    expect(histogramDelta(null, end!).counts).toEqual([150, 190, 200, 200]);
  });

  it('interpolates like histogram_quantile', () => {
    const delta = histogramDelta(start, end!);
    // rank 99 of 100 lies in (5, 10]: 90 -> 100 => 5 + 5 * (99 - 90) / 10 = 9.5
    expect(histogramQuantile(delta, 0.99)).toBeCloseTo(9.5);
    // rank 50 in the first bucket (0, 1]: 0 + 1 * 50 / 50 = 1
    expect(histogramQuantile(delta, 0.5)).toBeCloseTo(1);
  });

  it('returns the largest finite bound for a rank in +Inf and null without data', () => {
    expect(
      histogramQuantile({ bounds: [1, 5, Number.POSITIVE_INFINITY], counts: [0, 50, 100] }, 0.99),
    ).toBe(5);
    expect(
      histogramQuantile({ bounds: [1, Number.POSITIVE_INFINITY], counts: [0, 0] }, 0.99),
    ).toBeNull();
  });
});

describe('parseGauge (M6.2 RSS)', () => {
  it('reads a gauge, sums label sets and ignores longer names', () => {
    const text = [
      '# HELP ronnage_process_resident_memory_bytes Resident memory size in bytes.',
      'ronnage_process_resident_memory_bytes 123456789',
      'ronnage_process_resident_memory_bytes_extra 5',
      'other{zone="a"} 2',
      'other{zone="b"} 3',
    ].join('\n');
    expect(parseGauge(text, RSS_GAUGE)).toBe(123456789);
    expect(parseGauge(text, 'other')).toBe(5);
    expect(parseGauge(text, 'missing')).toBeNull();
  });
});
