/**
 * Running bots (docs/milestones/M4.5.md §12.3, ADR 0016): which bots run (`--run <share>`) and how
 * the speeds of the paths the bots receive are classified (walk / run / other). Pure.
 */

/** Speeds within this tolerance of walk / run speed count as such (m/s). */
export const SPEED_EPSILON = 1e-6;

/**
 * Whether bot `index` runs with share `share` (0..1): the running bots are spread evenly over the
 * indices (share 0.5 = every second bot, starting with the second; 1 = all; 0 = none), so a short
 * run with few bots still gets the requested mix.
 */
export function isRunningBot(index: number, share: number): boolean {
  if (!(share > 0)) return false;
  if (share >= 1) return true;
  return Math.floor((index + 1) * share) > Math.floor(index * share);
}

export type SpeedClass = 'walk' | 'run' | 'other';

/** Walk speed (`welcome.playerSpeedMps`) and running speed (× `balance.movement.run_factor`). */
export function classifySpeed(speed: number, walkMps: number, runFactor: number): SpeedClass {
  if (Math.abs(speed - walkMps) <= SPEED_EPSILON) return 'walk';
  if (Math.abs(speed - walkMps * runFactor) <= SPEED_EPSILON) return 'run';
  return 'other';
}

/** Every `path` a bot received, by speed class; `retimed` = of those, re-timed paths. */
export interface SpeedCounters {
  walk: number;
  run: number;
  other: number;
  retimed: number;
  /** Distinct speeds of the `other` paths (for the error message), at most a few. */
  otherSpeeds: number[];
}

export function emptySpeedCounters(): SpeedCounters {
  return { walk: 0, run: 0, other: 0, retimed: 0, otherSpeeds: [] };
}

/** Most distinct unexpected speeds kept per bot / summary. */
const MAX_OTHER_SPEEDS = 5;

/** Counts one received path into `counters`. */
export function countPathSpeed(
  counters: SpeedCounters,
  path: { speed: number; retimed?: boolean },
  walkMps: number,
  runFactor: number,
): void {
  const kind = classifySpeed(path.speed, walkMps, runFactor);
  counters[kind]++;
  if (path.retimed === true) counters.retimed++;
  if (
    kind === 'other' &&
    counters.otherSpeeds.length < MAX_OTHER_SPEEDS &&
    !counters.otherSpeeds.includes(path.speed)
  ) {
    counters.otherSpeeds.push(path.speed);
  }
}

/** Adds `from` into `into` (summary). */
export function addSpeedCounters(into: SpeedCounters, from: SpeedCounters): void {
  into.walk += from.walk;
  into.run += from.run;
  into.other += from.other;
  into.retimed += from.retimed;
  for (const speed of from.otherSpeeds) {
    if (into.otherSpeeds.length >= MAX_OTHER_SPEEDS) break;
    if (!into.otherSpeeds.includes(speed)) into.otherSpeeds.push(speed);
  }
}
