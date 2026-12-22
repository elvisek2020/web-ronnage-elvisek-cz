/**
 * M6.2 (docs/milestones/M6.2.md §3.1): the telemetry heat map on the 1024 m world. The grid shows
 * only the bounding box of the cells with samples (a 1024 m zone has up to 128 x 128 cells) and
 * `--bbox x0,z0,x1,z1` limits every format to a rectangle in metres.
 */
import { describe, expect, it } from 'vitest';
import {
  cellsInBbox,
  EXIT_OK,
  EXIT_USAGE,
  formatHeatGrid,
  parseBbox,
  parseTelemetryArgs,
  runTelemetryCli,
} from '../src/cli/telemetry-command';
import { createMemoryTelemetryHeatRepository } from '../src/persistence/memory-telemetry';
import type { HeatCellSample } from '../src/telemetry/types';
import { TEST_EPOCH_MS } from './support-http';

const HOUR = new Date(TEST_EPOCH_MS - 3600 * 1000);
const row = (cellX: number, cellZ: number, samples: number) =>
  ({
    zoneId: 'zone.greenhollow',
    bucketStart: HOUR,
    cellX,
    cellZ,
    samples,
  }) satisfies HeatCellSample;

async function run(rows: HeatCellSample[], ...argv: string[]) {
  const heat = createMemoryTelemetryHeatRepository();
  await heat.addSamples(rows);
  const out: string[] = [];
  const err: string[] = [];
  const code = await runTelemetryCli(argv, {
    heat,
    now: () => TEST_EPOCH_MS,
    out: (text) => void out.push(text),
    err: (text) => void err.push(text),
  });
  return { code, out: out.join(''), err: err.join('') };
}

describe('telemetry heat on the 1024 m world (M6.2)', () => {
  it('parses --bbox and refuses malformed boxes', () => {
    expect(parseBbox('0,0,256,256')).toEqual({ x0: 0, z0: 0, x1: 256, z1: 256 });
    expect(parseBbox(' 640, 640 ,1024,1024')).toEqual({ x0: 640, z0: 640, x1: 1024, z1: 1024 });
    for (const bad of ['0,0,256', '0,0,0,10', '10,0,5,20', '-1,0,5,5', 'a,b,c,d', '0,0,1e3,9']) {
      expect(parseBbox(bad)).toBeNull();
    }
    const parsed = parseTelemetryArgs(['heat', '--bbox', '0,0,256,256'], TEST_EPOCH_MS);
    expect(parsed.ok && parsed.command.kind === 'heat' && parsed.command.bbox).toEqual({
      x0: 0,
      z0: 0,
      x1: 256,
      z1: 256,
    });
    expect(parseTelemetryArgs(['heat', '--bbox', 'x'], TEST_EPOCH_MS).ok).toBe(false);
    expect(parseTelemetryArgs(['stats', '--bbox', '0,0,1,1'], TEST_EPOCH_MS).ok).toBe(false);
  });

  it('the grid of far-apart cells spans only their bounding box', () => {
    const grid = formatHeatGrid([
      { zoneId: 'zone.greenhollow', cellX: 100, cellZ: 90, samples: 4 },
      { zoneId: 'zone.greenhollow', cellX: 103, cellZ: 91, samples: 1 },
    ]);
    const rows = grid.trim().split('\n').slice(2);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toBe('720 |@   |');
    expect(rows[1]).toBe('728 |   -|'); // 1/4 of the busiest cell
  });

  it('--bbox keeps the cells whose centre lies inside, in every format', async () => {
    const rows = [row(1, 1, 5), row(40, 40, 3), row(120, 120, 9)];
    expect(
      cellsInBbox(
        rows.map((r) => ({ zoneId: r.zoneId, cellX: r.cellX, cellZ: r.cellZ, samples: r.samples })),
        { x0: 0, z0: 0, x1: 256, z1: 256 },
      ),
    ).toHaveLength(1);
    const csv = await run(rows, 'heat', '--format', 'csv', '--bbox', '256,256,1024,1024');
    expect(csv.code).toBe(EXIT_OK);
    expect(csv.out.trim().split('\n')).toEqual([
      'zone_id,cell_x,cell_z,x_m,z_m,samples',
      'zone.greenhollow,120,120,964,964,9',
      'zone.greenhollow,40,40,324,324,3',
    ]);
    const grid = await run(rows, 'heat', '--bbox', '0,0,256,256');
    expect(grid.out).toContain('zone zone.greenhollow: 1 cells, 5 samples');
    const usage = await run(rows, 'heat', '--bbox', '5,5,1,1');
    expect(usage.code).toBe(EXIT_USAGE);
  });
});
