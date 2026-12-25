import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Schema } from '@colyseus/schema';
import { describe, expect, it } from 'vitest';
import { createMetrics } from '../src/metrics';
import { LootState, MobState, PlayerState, ZoneState } from '../src/rooms/zone-state';

/**
 * Golden lists of M4.20 (docs/milestones/M4.20.md §3). A changed list is a changed file in `__golden__` and a line in
 * the commit. Write anew: `pnpm vitest run --project server golden -u`.
 */
/** prom-client reads these from /proc, so only Linux has them (CI and production, not a Mac). */
const LINUX_ONLY = new Set([
  'ronnage_process_heap_bytes',
  'ronnage_process_max_fds',
  'ronnage_process_open_fds',
  'ronnage_process_virtual_memory_bytes',
]);

const lines = (rows: readonly string[]): string => `${rows.join('\n')}\n`;

describe('golden lists: metrics', () => {
  it('every own metric with its type and labels', async () => {
    // Grafana (ops/grafana) and the alerts read these names. The default metrics of Node differ by platform.
    const rows = createMetrics()
      .registry.getMetricsAsArray()
      .filter(({ name }) => name.startsWith('ronnage_') && !LINUX_ONLY.has(name))
      .map((metric) => {
        const { labelNames = [] } = metric as { labelNames?: readonly string[] };
        return [metric.type, metric.name, ...[...labelNames].sort()].join(' ');
      })
      .sort();
    expect(rows.length).toBeGreaterThan(100);
    await expect(lines(rows)).toMatchFileSnapshot('./__golden__/metrics.txt');
  });
});

describe('golden lists: state on the wire', () => {
  /** What of a field reaches the wire: its type without the classes of the children. */
  const typeOf = (type: unknown): string =>
    JSON.stringify(type, (_, value: unknown) =>
      typeof value === 'function' ? value.name : value,
    ).replaceAll('"', '');

  const fieldsOf = (state: typeof Schema): string[] => {
    const metadata = (state as unknown as Record<symbol, Record<number, FieldOfSchema>>)[
      Symbol.metadata
    ]!;
    const fields: string[] = [];
    for (let index = 0; metadata[index] !== undefined; index++) {
      const { name, type, tag } = metadata[index]!;
      fields.push(`${index} ${name} ${typeOf(type)}${tag === undefined ? '' : ' view'}`);
    }
    return fields;
  };

  it.each([
    ['PlayerState', PlayerState],
    ['MobState', MobState],
    ['LootState', LootState],
    ['ZoneState', ZoneState],
  ] as const)('%s only grows at its end', async (name, state) => {
    const file = `./__golden__/state-${name}.txt`;
    const fields = fieldsOf(state as unknown as typeof Schema);
    // Also with `-u`: Colyseus sends the index, so a moved or dropped field needs a new PROTOCOL_VERSION. Then, and
    // only then, delete the file by hand first.
    const path = fileURLToPath(new URL(file, import.meta.url));
    const known = existsSync(path) ? readFileSync(path, 'utf8').trimEnd().split('\n') : [];
    expect(fields.slice(0, known.length)).toEqual(known);
    await expect(lines(fields)).toMatchFileSnapshot(file);
  });
});

interface FieldOfSchema {
  readonly name: string;
  readonly type: unknown;
  readonly tag?: number;
}
