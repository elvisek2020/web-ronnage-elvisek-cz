/** Summary math and the verdict of a bot run (docs/milestones/M2.md §8.2). Pure. */
import type { CombatCounters } from './combat';
import type { WalkCounters } from './walk';

/** What one bot reports at the end of the run. */
export interface BotReport {
  label: string;
  joined: boolean;
  /** Why the bot could not join (HTTP step, join rejection, bundle mismatch…). */
  failure?: string;
  walk: WalkCounters;
  /** Combat counters (M3): attacks, kills, deaths, respawns, `combat_rejected` by reason. */
  combat: CombatCounters;
  /** `error` messages from the server by code. */
  errors: Record<string, number>;
  /** Connection drops (the SDK may have reconnected afterwards). */
  drops: number;
  /** The room left without a consented leave (kicked, reconnection failed…). */
  unexpectedLeave: boolean;
}

/** One sample of a joined bot: players in its view vs. all players in the zone. */
export interface VisibilitySample {
  visible: number;
  total: number;
  /** Taken after every bot had finished joining (or failing). */
  steady: boolean;
}

export interface Distribution {
  samples: number;
  min: number | null;
  median: number | null;
  max: number | null;
}

export interface RunSummary {
  bots: number;
  joined: number;
  failed: number;
  /** Failure reasons with counts. */
  failures: Record<string, number>;
  moves: {
    sent: number;
    paths: number;
    /** M4.2: paths cut to max_path_length_m (long detours); `detour` refusals are in `rejected`. */
    partial: number;
    rejected: Record<string, number>;
    unanswered: number;
  };
  /** Summed combat counters of all bots (not part of the verdict). */
  combat: CombatCounters;
  errors: Record<string, number>;
  drops: number;
  unexpectedLeaves: number;
  /** Steady-state samples only (after the ramp). */
  visible: Distribution;
  total: Distribution;
  /** Tick p99 over the run in ms (null: no metrics, no observations or the fetch failed). */
  tickP99Ms: number | null;
  metricsError?: string;
  durationS: number;
}

/** Median of the values (mean of the two middle ones for an even count); null when empty. */
export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[mid] as number)
    : ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
}

export function distribution(values: readonly number[]): Distribution {
  if (values.length === 0) return { samples: 0, min: null, median: null, max: null };
  return {
    samples: values.length,
    min: Math.min(...values),
    median: median(values),
    max: Math.max(...values),
  };
}

function addCounts(
  into: Record<string, number>,
  from: Readonly<Record<string, number | undefined>>,
) {
  for (const [key, value] of Object.entries(from)) {
    if (value) into[key] = (into[key] ?? 0) + value;
  }
}

export function summarize(
  reports: readonly BotReport[],
  samples: readonly VisibilitySample[],
  extra: { tickP99Ms: number | null; metricsError?: string; durationS: number },
): RunSummary {
  const failures: Record<string, number> = {};
  const errors: Record<string, number> = {};
  const rejected: Record<string, number> = {};
  const moves = { sent: 0, paths: 0, partial: 0, rejected, unanswered: 0 };
  const combat: CombatCounters = {
    attacks: 0,
    started: 0,
    stopped: 0,
    kills: 0,
    deaths: 0,
    respawns: 0,
    rejected: {},
  };
  let drops = 0;
  let unexpectedLeaves = 0;
  for (const report of reports) {
    if (!report.joined)
      failures[report.failure ?? 'unknown'] = (failures[report.failure ?? 'unknown'] ?? 0) + 1;
    addCounts(errors, report.errors);
    addCounts(rejected, report.walk.rejected);
    moves.sent += report.walk.sent;
    moves.paths += report.walk.paths;
    moves.partial += report.walk.partial;
    moves.unanswered += report.walk.unanswered;
    combat.attacks += report.combat.attacks;
    combat.started += report.combat.started;
    combat.stopped += report.combat.stopped;
    combat.kills += report.combat.kills;
    combat.deaths += report.combat.deaths;
    combat.respawns += report.combat.respawns;
    addCounts(combat.rejected, report.combat.rejected);
    drops += report.drops;
    if (report.unexpectedLeave) unexpectedLeaves++;
  }
  const steady = samples.filter((s) => s.steady);
  const joined = reports.filter((r) => r.joined).length;
  const summary: RunSummary = {
    bots: reports.length,
    joined,
    failed: reports.length - joined,
    failures,
    moves,
    combat,
    errors,
    drops,
    unexpectedLeaves,
    visible: distribution(steady.map((s) => s.visible)),
    total: distribution(steady.map((s) => s.total)),
    tickP99Ms: extra.tickP99Ms,
    durationS: extra.durationS,
  };
  if (extra.metricsError !== undefined) summary.metricsError = extra.metricsError;
  return summary;
}

export interface VerdictOptions {
  assertAoi: boolean;
  maxTickP99Ms?: number;
}

/** Reasons the run failed (empty = success, exit 0). */
export function verdict(summary: RunSummary, options: VerdictOptions): string[] {
  const problems: string[] = [];
  if (summary.failed > 0) problems.push(`${summary.failed}/${summary.bots} bots did not join`);
  const errorCount = Object.values(summary.errors).reduce((a, b) => a + b, 0);
  if (errorCount > 0) problems.push(`${errorCount} error message(s) from the server`);
  if (summary.drops > 0) problems.push(`${summary.drops} connection drop(s)`);
  if (summary.unexpectedLeaves > 0)
    problems.push(`${summary.unexpectedLeaves} unexpected leave(s)`);
  if (options.assertAoi) {
    const { median: visible } = summary.visible;
    const { median: total } = summary.total;
    if (visible === null || total === null) {
      problems.push('AOI: no visibility samples after the ramp (run longer)');
    } else if (!(visible < total)) {
      problems.push(`AOI: median visible ${visible} is not below the median total ${total}`);
    }
  }
  if (options.maxTickP99Ms !== undefined) {
    if (summary.tickP99Ms === null) {
      problems.push(
        `tick p99 unavailable${summary.metricsError ? ` (${summary.metricsError})` : ''}`,
      );
    } else if (summary.tickP99Ms > options.maxTickP99Ms) {
      problems.push(`tick p99 ${summary.tickP99Ms.toFixed(1)} ms > ${options.maxTickP99Ms} ms`);
    }
  }
  return problems;
}

const counts = (record: Readonly<Record<string, number>>): string => {
  const entries = Object.entries(record).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return entries.length === 0 ? 'none' : entries.map(([k, v]) => `${k} ${v}`).join(', ');
};

const dist = (d: Distribution): string =>
  d.samples === 0 ? 'no samples' : `min ${d.min} / median ${d.median} / max ${d.max}`;

/** Human-readable summary lines (no credentials, no tokens). */
export function formatSummary(summary: RunSummary): string[] {
  const rejectedTotal = Object.values(summary.moves.rejected).reduce((a, b) => a + b, 0);
  const lines = [
    `bots: ${summary.joined}/${summary.bots} joined` +
      (summary.failed > 0 ? ` (failed: ${counts(summary.failures)})` : ''),
    `moves: ${summary.moves.sent} sent, ${summary.moves.paths} paths (${summary.moves.partial} partial), ` +
      `${rejectedTotal} rejected` +
      (rejectedTotal > 0 ? ` (${counts(summary.moves.rejected)})` : '') +
      `, detour ${summary.moves.rejected.detour ?? 0}, ${summary.moves.unanswered} unanswered`,
    `combat: ${summary.combat.attacks} attacks (${summary.combat.started} started), ` +
      `${summary.combat.kills} kills, ${summary.combat.deaths} deaths, ` +
      `${summary.combat.respawns} respawns, rejected ${counts(summary.combat.rejected)}`,
    `errors: ${counts(summary.errors)}; drops ${summary.drops}; unexpected leaves ${summary.unexpectedLeaves}`,
    `visible players per bot: ${dist(summary.visible)} vs. total ${dist(summary.total)} (${summary.visible.samples} samples after the ramp)`,
  ];
  if (summary.tickP99Ms !== null) lines.push(`tick p99: ${summary.tickP99Ms.toFixed(2)} ms`);
  else if (summary.metricsError) lines.push(`tick p99: unavailable (${summary.metricsError})`);
  lines.push(`duration: ${summary.durationS.toFixed(1)} s`);
  return lines;
}
