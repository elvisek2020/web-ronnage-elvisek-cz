/**
 * The telemetry CLI without I/O wiring (P1.2, ADR 0026, docs/milestones/P1.2.md §5.4): heat map
 * read-out (ASCII grid, CSV, JSON), table stats and a manual purge. `telemetry.ts` binds it to
 * PostgreSQL; tests bind it to `createMemoryTelemetryHeatRepository`.
 *
 * The heat map holds no ids at all (zone, hour, 8 m cell, count), so nothing printed here can
 * identify a player. Zone ids still go through `terminalSafe` (they come from the database).
 */
import { parseArgs } from 'node:util';
import {
  TELEMETRY_HEAT_CELL_M,
  type HeatCellTotal,
  type TelemetryHeatRepository,
} from '../telemetry/types';
import { safeErrorMessage } from './moderation-command';
import { isoMinute, parseIntInRange, terminalSafe, terminalSafeJson } from './reports-command';

export const EXIT_OK = 0;
export const EXIT_ERROR = 1;
export const EXIT_USAGE = 2;

export const DEFAULT_HEAT_SINCE_DAYS = 7;
export const DEFAULT_TELEMETRY_PURGE_DAYS = 90;
/** Density ramp of the `grid` format, from no samples to the busiest cell. */
export const HEAT_GRID_RAMP = ' .:-=+*#%@';

/** Bounds of `purge --days` (1 day – 10 years). */
export const TELEMETRY_PURGE_DAYS_MIN = 1;
export const TELEMETRY_PURGE_DAYS_MAX = 3650;
/** Bounds of TELEMETRY_RETENTION_DAYS (same as config.ts). */
export const TELEMETRY_RETENTION_DAYS_MIN = 7;
export const TELEMETRY_RETENTION_DAYS_MAX = 3650;
/** Upper bound of `heat --top`. */
export const HEAT_TOP_MAX = 100_000;

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

export const TELEMETRY_USAGE = `Usage: telemetry <command> [options]

Commands:
  heat  [--zone <id>] [--since <7d|24h|ISO>] [--until <ISO>] [--format grid|csv|json] [--top N]
        [--bbox x0,z0,x1,z1]
        player position heat map in 8 m cells summed over the range (default: last ${DEFAULT_HEAT_SINCE_DAYS} days,
        all zones, grid). grid = one character per cell (north up, ramp "${HEAT_GRID_RAMP}") over the
        bounding box of the cells with samples only (the 1024 x 1536 m zone has up to 128 x 192 cells),
        csv = zone_id,cell_x,cell_z,x_m,z_m,samples, json = array; --top N = only the N busiest cells;
        --bbox = only cells whose centre lies in the rectangle (metres, e.g. 0,0,256,256 = the valley).
  stats [--json]                     rows, oldest and newest hour bucket
  purge [--days N]                   delete heat rows older than N days
                                     (default TELEMETRY_RETENTION_DAYS or ${DEFAULT_TELEMETRY_PURGE_DAYS})

Environment: DATABASE_URL (default postgres://ronnage:ronnage@localhost:5432/ronnage).
Exit codes: 0 ok, 1 error (database), 2 usage.
`;

export type HeatFormat = 'grid' | 'csv' | 'json';

/** M6.2: `--bbox x0,z0,x1,z1` in metres (x0 < x1, z0 < z1). */
export interface HeatBbox {
  readonly x0: number;
  readonly z0: number;
  readonly x1: number;
  readonly z1: number;
}

/** Largest coordinate `--bbox` accepts (metres; zones are at most 2048 m). */
export const HEAT_BBOX_MAX_M = 65_536;

export type TelemetryCommand =
  | { readonly kind: 'help' }
  | {
      readonly kind: 'heat';
      readonly zoneId: string | null;
      readonly since: Date;
      readonly until: Date;
      readonly format: HeatFormat;
      readonly top: number | null;
      /** M6.2: only cells whose centre lies in this rectangle (metres); absent = all. */
      readonly bbox?: HeatBbox;
    }
  | { readonly kind: 'stats'; readonly json: boolean }
  | { readonly kind: 'purge'; readonly days: number | null };

export type TelemetryParseResult =
  | { readonly ok: true; readonly command: TelemetryCommand }
  | { readonly ok: false; readonly error: string };

export interface TelemetryCliDeps {
  readonly heat: TelemetryHeatRepository;
  /** Wall clock in epoch ms. */
  readonly now: () => number;
  /** TELEMETRY_RETENTION_DAYS when set (validated), the default of `purge`. */
  readonly retentionDays?: number;
  readonly out: (text: string) => void;
  readonly err: (text: string) => void;
}

const HEAT_FORMATS: readonly HeatFormat[] = ['grid', 'csv', 'json'];
/** Content ids: `zone.start`, `zone_2` (no spaces, no wildcards). */
const ZONE_ID_PATTERN = /^[a-z0-9][a-z0-9_.-]{0,63}$/;
/** `7d`, `24h`, `90m` (relative to now). */
const RELATIVE_PATTERN = /^(\d{1,6})([dhm])$/;
/** `2026-12-21`, `2026-12-21T10:00`, `2026-12-21T10:00:00Z`, `…+01:00` (date first, no free text). */
const ISO_PATTERN =
  /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

/**
 * `7d` / `24h` / `90m` (back from `nowMs`) or an ISO date/time (a bare date is UTC midnight, a time
 * without an offset is UTC) → a Date; null when malformed.
 */
export function parseTimeArg(text: string, nowMs: number): Date | null {
  const value = text.trim();
  const relative = RELATIVE_PATTERN.exec(value);
  if (relative) {
    const amount = Number(relative[1]);
    const unit = relative[2] === 'd' ? DAY_MS : relative[2] === 'h' ? HOUR_MS : MINUTE_MS;
    return new Date(nowMs - amount * unit);
  }
  if (!ISO_PATTERN.test(value)) return null;
  const normalized = value.replace(' ', 'T');
  // A date-time without an offset would be local time for Date.parse: pin it to UTC.
  const withZone =
    /T/.test(normalized) && !/(?:Z|[+-]\d{2}:?\d{2})$/.test(normalized)
      ? `${normalized}Z`
      : normalized;
  const ms = Date.parse(withZone);
  return Number.isFinite(ms) ? new Date(ms) : null;
}

const usageError = (error: string): TelemetryParseResult => ({ ok: false, error });

type CommandName = Exclude<TelemetryCommand['kind'], 'help'>;

/** Options each command accepts (anything else is a usage error). */
const ALLOWED_OPTIONS: Record<CommandName, readonly string[]> = {
  heat: ['zone', 'since', 'until', 'format', 'top', 'bbox'],
  stats: ['json'],
  purge: ['days'],
};

/** Relative times (`7d`, `24h`, `90m`) resolve against `nowMs`. */
export function parseTelemetryArgs(argv: readonly string[], nowMs: number): TelemetryParseResult {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      strict: true,
      options: {
        zone: { type: 'string' },
        since: { type: 'string' },
        until: { type: 'string' },
        format: { type: 'string' },
        top: { type: 'string' },
        bbox: { type: 'string' },
        days: { type: 'string' },
        json: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
    });
  } catch (error) {
    return usageError(terminalSafe(error instanceof Error ? error.message : String(error)));
  }
  const { values, positionals } = parsed;
  if (values.help === true) return { ok: true, command: { kind: 'help' } };
  const [name, ...rest] = positionals;
  if (name === undefined) return usageError('missing command');
  if (name === 'help') return { ok: true, command: { kind: 'help' } };
  if (!Object.hasOwn(ALLOWED_OPTIONS, name)) {
    return usageError(`unknown command: ${terminalSafe(name)}`);
  }
  const kind = name as CommandName;
  const allowed = ALLOWED_OPTIONS[kind];
  for (const option of Object.keys(values)) {
    if (!allowed.includes(option)) return usageError(`${kind} does not accept --${option}`);
  }
  if (rest.length > 0) return usageError(`${kind} takes no arguments`);

  switch (kind) {
    case 'heat': {
      let zoneId: string | null = null;
      if (values.zone !== undefined) {
        if (!ZONE_ID_PATTERN.test(values.zone)) {
          return usageError(
            '--zone must be a zone id (lower-case letters, digits, "_", "." or "-")',
          );
        }
        zoneId = values.zone;
      }
      const since =
        values.since === undefined
          ? new Date(nowMs - DEFAULT_HEAT_SINCE_DAYS * DAY_MS)
          : parseTimeArg(values.since, nowMs);
      if (since === null)
        return usageError('--since must be like 7d, 24h, 90m or an ISO date/time');
      const until =
        values.until === undefined ? new Date(nowMs) : parseTimeArg(values.until, nowMs);
      if (until === null) return usageError('--until must be like 1d, 2h, 30m or an ISO date/time');
      if (since.getTime() >= until.getTime()) return usageError('--since must be before --until');
      const format = values.format ?? 'grid';
      if (!(HEAT_FORMATS as readonly string[]).includes(format)) {
        return usageError(`--format must be one of ${HEAT_FORMATS.join(', ')}`);
      }
      let top: number | null = null;
      if (values.top !== undefined) {
        top = parseIntInRange(values.top, 1, HEAT_TOP_MAX);
        if (top === null) return usageError(`--top must be an integer 1-${HEAT_TOP_MAX}`);
      }
      let bbox: HeatBbox | null = null;
      if (values.bbox !== undefined) {
        bbox = parseBbox(values.bbox);
        if (bbox === null) {
          return usageError(
            `--bbox must be x0,z0,x1,z1 in metres (0-${HEAT_BBOX_MAX_M}, x0 < x1, z0 < z1)`,
          );
        }
      }
      return {
        ok: true,
        command: {
          kind,
          zoneId,
          since,
          until,
          format: format as HeatFormat,
          top,
          ...(bbox ? { bbox } : {}),
        },
      };
    }
    case 'stats':
      return { ok: true, command: { kind, json: values.json === true } };
    case 'purge': {
      if (values.days === undefined) return { ok: true, command: { kind, days: null } };
      const days = parseIntInRange(values.days, TELEMETRY_PURGE_DAYS_MIN, TELEMETRY_PURGE_DAYS_MAX);
      if (days === null) {
        return usageError(
          `--days must be an integer ${TELEMETRY_PURGE_DAYS_MIN}-${TELEMETRY_PURGE_DAYS_MAX}`,
        );
      }
      return { ok: true, command: { kind, days } };
    }
  }
}

/** M6.2: `x0,z0,x1,z1` (non-negative numbers, at most HEAT_BBOX_MAX_M, x0 < x1, z0 < z1) or null. */
export function parseBbox(text: string): HeatBbox | null {
  const parts = text.split(',').map((part) => part.trim());
  if (parts.length !== 4 || parts.some((part) => !/^\d{1,5}(?:\.\d{1,3})?$/.test(part))) {
    return null;
  }
  const [x0, z0, x1, z1] = parts.map(Number) as [number, number, number, number];
  if ([x0, z0, x1, z1].some((v) => v > HEAT_BBOX_MAX_M) || x0 >= x1 || z0 >= z1) return null;
  return { x0, z0, x1, z1 };
}

/** M6.2: cells whose centre lies in the box (half-open, like zone areas). */
export function cellsInBbox(cells: readonly HeatCellTotal[], bbox: HeatBbox): HeatCellTotal[] {
  return cells.filter((cell) => {
    const x = cellCentreM(cell.cellX);
    const z = cellCentreM(cell.cellZ);
    return x >= bbox.x0 && x < bbox.x1 && z >= bbox.z0 && z < bbox.z1;
  });
}

/**
 * TELEMETRY_RETENTION_DAYS from the environment: undefined when unset or empty, a number when
 * valid (7–3650, like config.ts), an Error otherwise (the CLI then exits with a usage error).
 */
export function telemetryRetentionDaysFromEnv(
  value: string | undefined,
): number | undefined | Error {
  if (value === undefined || value.trim() === '') return undefined;
  const days = parseIntInRange(
    value.trim(),
    TELEMETRY_RETENTION_DAYS_MIN,
    TELEMETRY_RETENTION_DAYS_MAX,
  );
  if (days === null) {
    return new Error(
      `TELEMETRY_RETENTION_DAYS must be an integer ${TELEMETRY_RETENTION_DAYS_MIN}-${TELEMETRY_RETENTION_DAYS_MAX}`,
    );
  }
  return days;
}

// --- formatting -----------------------------------------------------------------------------

/** Centre of a cell in metres (`cell × 8 + 4`). */
export const cellCentreM = (cell: number) =>
  cell * TELEMETRY_HEAT_CELL_M + TELEMETRY_HEAT_CELL_M / 2;

/** A CSV field: quoted when it contains a comma, quote or line break. */
function csvField(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/** `csv` output: header + one line per cell (x_m/z_m = cell centre in metres). */
export function formatHeatCsv(cells: readonly HeatCellTotal[]): string {
  const lines = ['zone_id,cell_x,cell_z,x_m,z_m,samples'];
  for (const cell of cells) {
    lines.push(
      [
        csvField(terminalSafe(cell.zoneId)),
        cell.cellX,
        cell.cellZ,
        cellCentreM(cell.cellX),
        cellCentreM(cell.cellZ),
        cell.samples,
      ].join(','),
    );
  }
  return lines.join('\n') + '\n';
}

/** `json` output: an array of cells with their centre in metres. */
export function formatHeatJson(cells: readonly HeatCellTotal[]): string {
  return (
    terminalSafeJson(
      cells.map((cell) => ({
        zoneId: cell.zoneId,
        cellX: cell.cellX,
        cellZ: cell.cellZ,
        xM: cellCentreM(cell.cellX),
        zM: cellCentreM(cell.cellZ),
        samples: cell.samples,
      })),
    ) + '\n'
  );
}

/** Ramp character of `samples` relative to the busiest cell (`max`): 0 → space, > 0 → at least `.`. */
export function rampChar(samples: number, max: number): string {
  if (samples <= 0 || max <= 0) return HEAT_GRID_RAMP[0] ?? ' ';
  const steps = HEAT_GRID_RAMP.length - 1;
  const level = Math.min(steps, Math.max(1, Math.ceil((samples / max) * steps)));
  return HEAT_GRID_RAMP[level] ?? '@';
}

/**
 * `grid` output: per zone a header and one line per cell row, north (smaller z) up, west (smaller
 * x) left, over the bounding box of the cells with samples. Each line starts with the z of the
 * row's north edge in metres; the frame `|` marks the box.
 */
export function formatHeatGrid(cells: readonly HeatCellTotal[]): string {
  const zones = new Map<string, HeatCellTotal[]>();
  for (const cell of cells) {
    const list = zones.get(cell.zoneId) ?? [];
    list.push(cell);
    zones.set(cell.zoneId, list);
  }
  const blocks: string[] = [];
  for (const zoneId of [...zones.keys()].sort()) {
    const zoneCells = zones.get(zoneId) ?? [];
    // Loops, not Math.min(...cells): a zone may have tens of thousands of cells.
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    let max = 0;
    let total = 0;
    for (const cell of zoneCells) {
      minX = Math.min(minX, cell.cellX);
      maxX = Math.max(maxX, cell.cellX);
      minZ = Math.min(minZ, cell.cellZ);
      maxZ = Math.max(maxZ, cell.cellZ);
      max = Math.max(max, cell.samples);
      total += cell.samples;
    }
    const byCell = new Map(zoneCells.map((cell) => [`${cell.cellX},${cell.cellZ}`, cell.samples]));
    const m = TELEMETRY_HEAT_CELL_M;
    const lines = [
      `zone ${terminalSafe(zoneId)}: ${zoneCells.length} cells, ${total} samples, busiest cell ${max}`,
      `x ${minX * m}–${(maxX + 1) * m} m (left → right), z ${minZ * m}–${(maxZ + 1) * m} m (top = north), 1 char = ${m} m, ramp "${HEAT_GRID_RAMP}"`,
    ];
    const labelWidth = String((maxZ + 1) * m).length;
    for (let z = minZ; z <= maxZ; z++) {
      let row = '';
      for (let x = minX; x <= maxX; x++) row += rampChar(byCell.get(`${x},${z}`) ?? 0, max);
      lines.push(`${String(z * m).padStart(labelWidth)} |${row}|`);
    }
    blocks.push(lines.join('\n'));
  }
  return blocks.join('\n\n') + '\n';
}

// --- commands -------------------------------------------------------------------------------

async function execute(command: TelemetryCommand, deps: TelemetryCliDeps): Promise<number> {
  const { out } = deps;
  switch (command.kind) {
    case 'help':
      out(TELEMETRY_USAGE);
      return EXIT_OK;

    case 'heat': {
      const totals = await deps.heat.totals({
        ...(command.zoneId === null ? {} : { zoneId: command.zoneId }),
        since: command.since,
        until: command.until,
      });
      const boxed = command.bbox ? cellsInBbox(totals, command.bbox) : totals;
      const cells = command.top === null ? boxed : boxed.slice(0, command.top);
      if (command.format === 'json') {
        out(formatHeatJson(cells));
        return EXIT_OK;
      }
      if (command.format === 'csv') {
        out(formatHeatCsv(cells));
        return EXIT_OK;
      }
      if (cells.length === 0) {
        out(
          `no heat samples between ${isoMinute(command.since)} and ${isoMinute(command.until)}\n`,
        );
        return EXIT_OK;
      }
      out(formatHeatGrid(cells));
      return EXIT_OK;
    }

    case 'stats': {
      const stats = await deps.heat.stats();
      if (command.json) {
        out(
          terminalSafeJson({
            rows: stats.rows,
            oldest: stats.oldest?.toISOString() ?? null,
            newest: stats.newest?.toISOString() ?? null,
          }) + '\n',
        );
        return EXIT_OK;
      }
      out(
        [
          `${'rows'.padEnd(7)} ${stats.rows}`,
          `${'oldest'.padEnd(7)} ${stats.oldest ? isoMinute(stats.oldest) : '-'}`,
          `${'newest'.padEnd(7)} ${stats.newest ? isoMinute(stats.newest) : '-'}`,
        ].join('\n') + '\n',
      );
      return EXIT_OK;
    }

    case 'purge': {
      const days = command.days ?? deps.retentionDays ?? DEFAULT_TELEMETRY_PURGE_DAYS;
      const cutoff = new Date(deps.now() - days * DAY_MS);
      const deleted = await deps.heat.deleteOlderThan(cutoff);
      out(
        `Deleted ${deleted} heat row(s) older than ${days} days (hour buckets before ${cutoff.toISOString()}).\n`,
      );
      return EXIT_OK;
    }
  }
}

/** Runs one command; never throws (database errors → message on `err`, EXIT_ERROR). */
export async function runTelemetryCommand(
  command: TelemetryCommand,
  deps: TelemetryCliDeps,
): Promise<number> {
  try {
    return await execute(command, deps);
  } catch (error) {
    deps.err(`error: ${safeErrorMessage(error)}\n`);
    return EXIT_ERROR;
  }
}

/** Parses and runs `argv` (usage errors print the usage and return 2). */
export async function runTelemetryCli(
  argv: readonly string[],
  deps: TelemetryCliDeps,
): Promise<number> {
  const parsed = parseTelemetryArgs(argv, deps.now());
  if (!parsed.ok) {
    deps.err(`telemetry: ${parsed.error}\n\n${TELEMETRY_USAGE}`);
    return EXIT_USAGE;
  }
  return runTelemetryCommand(parsed.command, deps);
}
