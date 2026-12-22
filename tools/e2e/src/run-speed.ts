/**
 * Walking and running speed for the E2E scenarios (`nav`, `steer`). The server is authoritative:
 * the speeds come from its `welcome` (`playerSpeedMps` = `balance.movement.player_speed_mps`,
 * `runFactor` = `balance.movement.run_factor`), never from constants in the scripts, so a balance
 * change (run_factor 1.4 -> 1.8, 2026-12) needs no script change and a scenario run against any
 * deployment checks that deployment's numbers.
 */
import type { WelcomeMessage } from '@ronnage/protocol';
import { E2eError } from './assert';

/** Speeds of player characters as the server announced them (m/s). */
export interface RunSpeeds {
  /** `welcome.playerSpeedMps` */
  readonly walkMps: number;
  /** `welcome.runFactor` */
  readonly runFactor: number;
  /** `walkMps * runFactor`: the server's exact expression (same double as `path.speed`). */
  readonly runMps: number;
}

/**
 * The speeds of a `welcome`. Throws an `E2eError` when it is missing or the numbers cannot drive
 * the running checks (walking speed not positive, `runFactor` not above 1 = running is off). Pure.
 */
export function runSpeedsOf(
  label: string,
  welcome: Pick<WelcomeMessage, 'playerSpeedMps' | 'runFactor'> | undefined,
): RunSpeeds {
  if (!welcome) throw new E2eError(`${label}: no welcome received`);
  const { playerSpeedMps: walkMps, runFactor } = welcome;
  if (!(Number.isFinite(walkMps) && walkMps > 0)) {
    throw new E2eError(`${label}: welcome.playerSpeedMps ${String(walkMps)} is not a speed`);
  }
  if (!(Number.isFinite(runFactor) && runFactor > 1)) {
    throw new E2eError(
      `${label}: welcome.runFactor ${String(runFactor)}, the scenario needs running on (> 1)`,
    );
  }
  return { walkMps, runFactor, runMps: walkMps * runFactor };
}

/** `walk 5 m/s, run 9 m/s (x1.8)` for the log. Pure. */
export function describeRunSpeeds(speeds: RunSpeeds): string {
  return `walk ${speeds.walkMps} m/s, run ${speeds.runMps} m/s (x${speeds.runFactor})`;
}
