/**
 * M4.19 (docs/milestones/M4.19.md §4): shape checks of the S→C `gm_bots` and `gm_bots_reports` (watching
 * staff only). A malformed message gives null: the panel keeps the last one.
 */
import {
  BOTS_LIMITS,
  BOTS_LOAD_OUTCOMES,
  BOTS_LOAD_PLACES,
  BOTS_SERVICE_STATES,
  BotsHoursSchema,
  BotsLoadStepSchema,
  type BotsHours,
  type BotsLoadPlace,
  type GmBotsLoad,
  type GmBotsMessage,
  type GmBotsMoving,
  type GmBotsRegion,
  type GmBotsReport,
  type GmBotsReportsMessage,
} from '@ronnage/protocol';

type Fields = Record<string, unknown>;

const MAX_STEPS = 32;
const MAX_REGIONS = 64;

const isFields = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;
const isText = (value: unknown, max = 128): value is string =>
  typeof value === 'string' && value.length <= max;
const oneOf = <T extends string>(value: unknown, list: readonly T[]): value is T =>
  (list as readonly unknown[]).includes(value);

/** Every entry must fit, else null. */
function all<T>(value: unknown, max: number, read: (entry: unknown) => T | null): T[] | null {
  if (!Array.isArray(value) || value.length > max) return null;
  const out: T[] = [];
  for (const entry of value) {
    const parsed = read(entry);
    if (parsed === null) return null;
    out.push(parsed);
  }
  return out;
}

const amountOrNull = (value: unknown): value is number | null => value === null || isAmount(value);

function toHours(value: unknown): BotsHours | null | undefined {
  if (value === null) return null;
  const parsed = BotsHoursSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

function toLoad(value: unknown): GmBotsLoad | null {
  if (!isFields(value)) return null;
  const { anchor, step, stepRemainingMs, remainingMs } = value;
  const steps = all(
    value.steps,
    MAX_STEPS,
    (entry): { place: BotsLoadPlace; count: number } | null =>
      isFields(entry) && oneOf(entry.place, BOTS_LOAD_PLACES) && isAmount(entry.count)
        ? { place: entry.place, count: entry.count }
        : null,
  );
  if (!isText(anchor) || !steps || !isAmount(stepRemainingMs) || !isAmount(remainingMs))
    return null;
  if (!Number.isInteger(step) || !steps[step as number]) return null;
  return { anchor, step: step as number, steps, stepRemainingMs, remainingMs };
}

function toMoving(value: unknown): GmBotsMoving | null {
  if (!isFields(value) || !oneOf(value.to, ['in', 'out'] as const) || !isAmount(value.etaMs))
    return null;
  return { to: value.to, etaMs: value.etaMs };
}

function toRegion(value: unknown): GmBotsRegion | null {
  if (!isFields(value)) return null;
  const { id, nameKey, minLevel, maxLevel } = value;
  if (!isText(id) || !isText(nameKey) || !isAmount(minLevel) || !isAmount(maxLevel)) return null;
  return { id, nameKey, minLevel, maxLevel };
}

export function toGmBots(value: unknown): GmBotsMessage | null {
  if (!isFields(value) || typeof value.enabled !== 'boolean') return null;
  const { enabled, service, life, wanted, online, joining } = value;
  if (!isFields(service) || !isFields(life)) return null;
  if (!oneOf(service.state, BOTS_SERVICE_STATES) || !amountOrNull(service.lastContactMs))
    return null;
  if (service.version !== null && !isText(service.version)) return null;
  const hours = toHours(life.hours);
  const chosen = all(life.regions, BOTS_LIMITS.maxRegions, (id) => (isText(id) ? id : null));
  if (typeof life.on !== 'boolean' || typeof life.awake !== 'boolean') return null;
  if (!isAmount(life.count) || !amountOrNull(life.remainingMs)) return null;
  if (hours === undefined || !chosen) return null;
  const load = value.load === null ? null : toLoad(value.load);
  if (load === null && value.load !== null) return null;
  if (!isAmount(wanted) || !isAmount(online) || !isAmount(joining)) return null;
  const errors = all(value.errors, 16, (entry) =>
    isFields(entry) && isText(entry.reason) && isAmount(entry.count)
      ? { reason: entry.reason, count: entry.count }
      : null,
  );
  const regions = all(value.regions, MAX_REGIONS, toRegion);
  if (!errors || !regions) return null;
  return {
    enabled,
    service: {
      state: service.state,
      lastContactMs: service.lastContactMs,
      version: service.version,
    },
    life: {
      on: life.on,
      count: life.count,
      hours,
      regions: chosen,
      remainingMs: life.remainingMs,
      awake: life.awake,
    },
    load,
    wanted,
    online,
    joining,
    // The server before 26 December 2026 does not say them.
    people: isAmount(value.people) ? value.people : 0,
    kept: isAmount(value.kept) ? value.kept : 0,
    resetting: value.resetting === true,
    moving: toMoving(value.moving),
    errors,
    regions,
  };
}

function toReport(value: unknown): GmBotsReport | null {
  if (!isFields(value)) return null;
  const { id, startedAt, endedAt, startedBy, outcome, serverVersion, budgetMs, count, minutes } =
    value;
  if (!isText(id) || !isText(startedBy) || !isText(serverVersion)) return null;
  if (!isAmount(startedAt) || !isAmount(endedAt) || !isAmount(budgetMs)) return null;
  if (!isAmount(count) || !isAmount(minutes) || !oneOf(outcome, BOTS_LOAD_OUTCOMES)) return null;
  const steps = all(value.steps, MAX_STEPS, (entry) => {
    const parsed = BotsLoadStepSchema.safeParse(entry);
    return parsed.success ? parsed.data : null;
  });
  if (!steps) return null;
  return {
    id,
    startedAt,
    endedAt,
    startedBy,
    outcome,
    serverVersion,
    budgetMs,
    count,
    minutes,
    steps,
  };
}

export function toGmBotsReports(value: unknown): GmBotsReportsMessage | null {
  const reports = isFields(value) ? all(value.reports, BOTS_LIMITS.keptReports, toReport) : null;
  return reports && { reports };
}
