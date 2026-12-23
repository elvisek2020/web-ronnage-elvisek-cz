import { AI_THINK_SECTION, PATH_SEARCH_SECTION, ROUTE_SEARCH_SECTION } from '@ronnage/sim';
import { describe, expect, it, vi } from 'vitest';
import { createMetrics } from '../src/metrics';
import { createZoneProfiler } from '../src/rooms/sim-profiler';
import { histogramCount } from './support-room';

function setup() {
  const metrics = createMetrics();
  let nowMs = 1000;
  const profiler = createZoneProfiler(metrics, 'zone.a', () => nowMs);
  const advance = (ms: number) => {
    nowMs += ms;
  };
  return { metrics, profiler, advance };
}

describe('createZoneProfiler', () => {
  it('times path searches into ronnage_path_search_duration_ms and returns the result', async () => {
    const { metrics, profiler, advance } = setup();
    const result = profiler.measure(PATH_SEARCH_SECTION, () => {
      advance(3);
      return { cells: [1, 2, 3] };
    });
    expect(result).toEqual({ cells: [1, 2, 3] });
    expect(await histogramCount(metrics.pathSearchDuration, { zone: 'zone.a' })).toBe(1);
    const { values } = await metrics.pathSearchDuration.get();
    expect(values.find((v) => v.metricName?.endsWith('_sum'))?.value).toBe(3);
  });

  it('times AI think passes into ronnage_ai_tick_duration_ms', async () => {
    const { metrics, profiler, advance } = setup();
    expect(profiler.measure(AI_THINK_SECTION, () => (advance(2), 'ok'))).toBe('ok');
    expect(await histogramCount(metrics.aiTickDuration, { zone: 'zone.a' })).toBe(1);
    expect(await histogramCount(metrics.pathSearchDuration)).toBe(0);
    const { values } = await metrics.aiTickDuration.get();
    expect(values.find((v) => v.metricName?.endsWith('_sum'))?.value).toBe(2);
  });

  it('M4.15: times route searches and sums the search time of a tick without nested double count', async () => {
    const { metrics, profiler, advance } = setup();
    profiler.measure(ROUTE_SEARCH_SECTION, () => advance(1));
    profiler.measure(AI_THINK_SECTION, () => {
      advance(4);
      profiler.measure(PATH_SEARCH_SECTION, () => advance(2));
    });
    expect(await histogramCount(metrics.comfort.routeSearchDuration, { zone: 'zone.a' })).toBe(1);
    expect(profiler.takeSearchMs()).toBe(3);
    expect(profiler.takeSearchMs()).toBe(0);
  });

  it('runs other sections untimed, exactly once', async () => {
    const { metrics, profiler } = setup();
    const fn = vi.fn(() => 42);
    expect(profiler.measure('aoi.update', fn)).toBe(42);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(await histogramCount(metrics.pathSearchDuration)).toBe(0);
    expect(await histogramCount(metrics.aiTickDuration)).toBe(0);
  });

  it('rethrows errors of the measured function (and still records the time)', async () => {
    const { metrics, profiler } = setup();
    const boom = new Error('boom');
    expect(() =>
      profiler.measure(PATH_SEARCH_SECTION, () => {
        throw boom;
      }),
    ).toThrow(boom);
    expect(await histogramCount(metrics.pathSearchDuration, { zone: 'zone.a' })).toBe(1);
  });
});
