/**
 * P1.2 (docs/milestones/P1.2.md §5.4, §13.1): the telemetry CLI on the memory heat repository with
 * a fixed clock: argument parsing (relative and ISO times, formats, bounds), the grid ramp and
 * layout, CSV and JSON, stats, purge with the retention default, exit codes and error output.
 */
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TELEMETRY_PURGE_DAYS,
  EXIT_ERROR,
  EXIT_OK,
  EXIT_USAGE,
  HEAT_GRID_RAMP,
  parseTelemetryArgs,
  parseTimeArg,
  rampChar,
  runTelemetryCli,
  TELEMETRY_USAGE,
  telemetryRetentionDaysFromEnv,
} from '../src/cli/telemetry-command';
import {
  createMemoryTelemetryHeatRepository,
  type MemoryTelemetryHeatRepository,
} from '../src/persistence/memory-telemetry';
import type { HeatCellSample } from '../src/telemetry/types';
import { TEST_EPOCH_MS } from './support-http';

const HOUR_MS = 3600 * 1000;
const DAY_MS = 24 * HOUR_MS;
/** The hour bucket of TEST_EPOCH_MS (2026-12-20T12:00Z) minus one hour. */
const HOUR = new Date(TEST_EPOCH_MS - HOUR_MS);

function cli(options: { retentionDays?: number } = {}) {
  const heat: MemoryTelemetryHeatRepository = createMemoryTelemetryHeatRepository();
  const out: string[] = [];
  const err: string[] = [];
  const deps = {
    heat,
    now: () => TEST_EPOCH_MS,
    ...options,
    out: (text: string) => void out.push(text),
    err: (text: string) => void err.push(text),
  };
  return {
    heat,
    async run(...argv: string[]) {
      out.length = 0;
      err.length = 0;
      const code = await runTelemetryCli(argv, deps);
      return { code, out: out.join(''), err: err.join('') };
    },
  };
}

const row = (cellX: number, cellZ: number, samples: number, zoneId = 'zone.start') =>
  ({ zoneId, bucketStart: HOUR, cellX, cellZ, samples }) satisfies HeatCellSample;

describe('parseTelemetryArgs', () => {
  it('heat defaults: last 7 days until now, every zone, grid, no top', () => {
    expect(parseTelemetryArgs(['heat'], TEST_EPOCH_MS)).toEqual({
      ok: true,
      command: {
        kind: 'heat',
        zoneId: null,
        since: new Date(TEST_EPOCH_MS - 7 * DAY_MS),
        until: new Date(TEST_EPOCH_MS),
        format: 'grid',
        top: null,
      },
    });
  });

  it('heat options: zone, relative and ISO times, format, top', () => {
    expect(
      parseTelemetryArgs(
        [
          'heat',
          '--zone',
          'zone.start',
          '--since',
          '24h',
          '--until',
          '2026-12-20T11:30',
          '--format',
          'csv',
          '--top',
          '5',
        ],
        TEST_EPOCH_MS,
      ),
    ).toEqual({
      ok: true,
      command: {
        kind: 'heat',
        zoneId: 'zone.start',
        since: new Date(TEST_EPOCH_MS - DAY_MS),
        until: new Date(Date.UTC(2026, 11, 20, 11, 30)),
        format: 'csv',
        top: 5,
      },
    });
  });

  it('parseTimeArg: d/h/m relative, ISO date (UTC midnight), ISO with offset; junk is null', () => {
    expect(parseTimeArg('7d', TEST_EPOCH_MS)).toEqual(new Date(TEST_EPOCH_MS - 7 * DAY_MS));
    expect(parseTimeArg('90m', TEST_EPOCH_MS)).toEqual(new Date(TEST_EPOCH_MS - 90 * 60_000));
    expect(parseTimeArg('2026-12-01', TEST_EPOCH_MS)).toEqual(new Date(Date.UTC(2026, 11, 1)));
    expect(parseTimeArg('2026-12-01T10:00:00+01:00', TEST_EPOCH_MS)).toEqual(
      new Date(Date.UTC(2026, 11, 1, 9)),
    );
    expect(parseTimeArg('2026-12-01 10:00Z', TEST_EPOCH_MS)).toEqual(
      new Date(Date.UTC(2026, 11, 1, 10)),
    );
    for (const text of ['', 'yesterday', '7w', '-7d', '2026-13-45', '12/01/2026', '7d; drop']) {
      expect(parseTimeArg(text, TEST_EPOCH_MS), text).toBeNull();
    }
  });

  it('stats and purge', () => {
    expect(parseTelemetryArgs(['stats', '--json'], TEST_EPOCH_MS)).toEqual({
      ok: true,
      command: { kind: 'stats', json: true },
    });
    expect(parseTelemetryArgs(['purge'], TEST_EPOCH_MS)).toEqual({
      ok: true,
      command: { kind: 'purge', days: null },
    });
    expect(parseTelemetryArgs(['purge', '--days', '30'], TEST_EPOCH_MS)).toEqual({
      ok: true,
      command: { kind: 'purge', days: 30 },
    });
  });

  it('usage errors', () => {
    for (const argv of [
      [],
      ['map'],
      ['heat', '--format', 'png'],
      ['heat', '--top', '0'],
      ['heat', '--zone', 'Zone Start'],
      ['heat', '--zone', 'zone.%'],
      ['heat', '--since', '1h', '--until', '2h'],
      ['heat', '--since', 'tomorrow'],
      ['heat', '--json'],
      ['heat', 'extra'],
      ['stats', '--days', '3'],
      ['purge', '--days', '0'],
      ['purge', '--days', '3651'],
      ['purge', '--zone', 'zone.start'],
    ]) {
      expect(parseTelemetryArgs(argv, TEST_EPOCH_MS), argv.join(' ')).toMatchObject({ ok: false });
    }
  });

  it('TELEMETRY_RETENTION_DAYS from the environment (7-3650 like config)', () => {
    expect(telemetryRetentionDaysFromEnv(undefined)).toBeUndefined();
    expect(telemetryRetentionDaysFromEnv(' ')).toBeUndefined();
    expect(telemetryRetentionDaysFromEnv('90')).toBe(90);
    expect(telemetryRetentionDaysFromEnv('6')).toBeInstanceOf(Error);
    expect(telemetryRetentionDaysFromEnv('ninety')).toBeInstanceOf(Error);
  });
});

describe('grid ramp', () => {
  it('maps 0 to a space, anything above 0 to at least "." and the maximum to "@"', () => {
    expect(rampChar(0, 10)).toBe(' ');
    expect(rampChar(1, 1000)).toBe('.');
    expect(rampChar(1000, 1000)).toBe('@');
    expect(rampChar(500, 1000)).toBe(HEAT_GRID_RAMP[5]);
    expect(rampChar(5, 0)).toBe(' ');
  });
});

describe('telemetry CLI commands', () => {
  it('heat grid: one block per zone, north up, framed rows with z labels', async () => {
    const env = cli();
    await env.heat.addSamples([
      row(10, 5, 9),
      row(12, 5, 1),
      row(11, 7, 3),
      row(0, 0, 2, 'zone.b'),
    ]);
    const result = await env.run('heat');
    expect(result.code).toBe(EXIT_OK);
    expect(result.out.split('\n')).toEqual([
      'zone zone.b: 1 cells, 2 samples, busiest cell 2',
      `x 0–8 m (left → right), z 0–8 m (top = north), 1 char = 8 m, ramp "${HEAT_GRID_RAMP}"`,
      '0 |@|',
      '',
      'zone zone.start: 3 cells, 13 samples, busiest cell 9',
      `x 80–104 m (left → right), z 40–64 m (top = north), 1 char = 8 m, ramp "${HEAT_GRID_RAMP}"`,
      '40 |@ .|',
      '48 |   |',
      '56 | - |',
      '',
    ]);
  });

  it('heat with no samples says so', async () => {
    const env = cli();
    expect((await env.run('heat', '--since', '1d')).out).toBe(
      'no heat samples between 2026-12-19T12:00Z and 2026-12-20T12:00Z\n',
    );
  });

  it('heat csv and json use cell centres in metres; --top keeps the busiest cells', async () => {
    const env = cli();
    await env.heat.addSamples([row(10, 5, 9), row(12, 5, 1), row(11, 7, 3)]);
    expect((await env.run('heat', '--format', 'csv')).out).toBe(
      'zone_id,cell_x,cell_z,x_m,z_m,samples\n' +
        'zone.start,10,5,84,44,9\n' +
        'zone.start,11,7,92,60,3\n' +
        'zone.start,12,5,100,44,1\n',
    );
    const json = JSON.parse(
      (await env.run('heat', '--format', 'json', '--top', '1')).out,
    ) as unknown;
    expect(json).toEqual([
      { zoneId: 'zone.start', cellX: 10, cellZ: 5, xM: 84, zM: 44, samples: 9 },
    ]);
  });

  it('heat filters by zone and time range', async () => {
    const env = cli();
    await env.heat.addSamples([
      row(1, 1, 5),
      row(2, 2, 7, 'zone.other'),
      { ...row(3, 3, 4), bucketStart: new Date(TEST_EPOCH_MS - 10 * DAY_MS) },
    ]);
    const csv = (await env.run('heat', '--zone', 'zone.start', '--format', 'csv')).out;
    expect(csv.trim().split('\n')).toEqual([
      'zone_id,cell_x,cell_z,x_m,z_m,samples',
      'zone.start,1,1,12,12,5',
    ]);
    const wide = (
      await env.run('heat', '--since', '30d', '--zone', 'zone.start', '--format', 'csv')
    ).out;
    expect(wide.trim().split('\n')).toHaveLength(3);
  });

  it('stats as text and JSON', async () => {
    const env = cli();
    expect((await env.run('stats')).out).toBe('rows    0\noldest  -\nnewest  -\n');
    await env.heat.addSamples([
      row(1, 1, 1),
      { ...row(1, 1, 1), bucketStart: new Date(TEST_EPOCH_MS - 3 * HOUR_MS) },
    ]);
    expect((await env.run('stats')).out).toBe(
      'rows    2\noldest  2026-12-20T09:00Z\nnewest  2026-12-20T11:00Z\n',
    );
    expect(JSON.parse((await env.run('stats', '--json')).out)).toEqual({
      rows: 2,
      oldest: '2026-12-20T09:00:00.000Z',
      newest: '2026-12-20T11:00:00.000Z',
    });
  });

  it('purge uses --days, else TELEMETRY_RETENTION_DAYS, else 90', async () => {
    const old = (days: number) => ({
      ...row(days, 0, 1),
      bucketStart: new Date(TEST_EPOCH_MS - days * DAY_MS - HOUR_MS),
    });
    const env = cli({ retentionDays: 30 });
    await env.heat.addSamples([old(10), old(40), old(100), row(0, 0, 1)]);
    expect(await env.run('purge')).toEqual({
      code: EXIT_OK,
      out: 'Deleted 2 heat row(s) older than 30 days (hour buckets before 2026-11-20T12:00:00.000Z).\n',
      err: '',
    });
    expect((await env.run('purge', '--days', '5')).out).toContain(
      'Deleted 1 heat row(s) older than 5 days',
    );
    const plain = cli();
    await plain.heat.addSamples([old(100), old(80)]);
    expect((await plain.run('purge')).out).toContain(
      `Deleted 1 heat row(s) older than ${DEFAULT_TELEMETRY_PURGE_DAYS} days`,
    );
  });

  it('zone ids are printed terminal-safe', async () => {
    const env = cli();
    await env.heat.addSamples([row(0, 0, 1, 'zone.\u001b[2Jx')]);
    for (const format of ['grid', 'csv']) {
      expect((await env.run('heat', '--format', format)).out).not.toContain('\u001b');
    }
    expect((await env.run('heat', '--format', 'json')).out).toContain('\\u001b');
  });

  it('database errors are exit 1; usage errors exit 2 with the usage; help exit 0', async () => {
    const env = cli();
    const broken = {
      ...env.heat,
      stats: () =>
        Promise.reject(
          Object.assign(new Error('Failed query … params'), {
            query: 'select',
            params: [],
            cause: Object.assign(new Error('timeout'), { code: '57014' }),
          }),
        ),
    };
    const err: string[] = [];
    const code = await runTelemetryCli(['stats'], {
      heat: broken,
      now: () => TEST_EPOCH_MS,
      out: () => {},
      err: (text) => void err.push(text),
    });
    expect(code).toBe(EXIT_ERROR);
    expect(err.join('')).toBe('error: database error 57014: timeout\n');
    const usage = await env.run('heat', '--format', 'png');
    expect(usage.code).toBe(EXIT_USAGE);
    expect(usage.err).toContain(TELEMETRY_USAGE);
    expect(await env.run('--help')).toEqual({ code: EXIT_OK, out: TELEMETRY_USAGE, err: '' });
  });
});
