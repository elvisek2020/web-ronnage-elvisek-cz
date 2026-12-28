/** HN: where a chandelier, its rope and the halberds are at a moment. Pure: all times are `performance.now()`. */
import type { DropNow } from '../../encounters/encounter-store';

/** It lies there for a breath before it is pulled up again (ms). */
const LIES_MS = 1_600;
/** `EncounterGuide` does not say how long one falls: longer than it ever takes (ms). */
const FALL_MS = 600;

export interface DropPose {
  /** 1 = it hangs up there, 0 = it lies on the ground. */
  readonly up: number;
  /** It falls now, 0-1. */
  readonly falls: number;
  /** 0-1: how much of its way back is done; 1 = the rope can be pulled. */
  readonly ready: number;
}

/** `againMs` = from the ground until it can be pulled again. */
export function dropPose(
  { downAtMs, readyAtMs }: DropNow,
  againMs: number,
  nowMs: number,
): DropPose {
  if (nowMs >= readyAtMs) return { up: 1, falls: 0, ready: 1 };
  if (downAtMs !== null && nowMs < downAtMs) {
    const falls = Math.min(Math.max(1 - (downAtMs - nowMs) / FALL_MS, 0), 1);
    return { up: 1 - falls * falls, falls, ready: 0 };
  }
  const ready = Math.min(Math.max(1 - (readyAtMs - nowMs) / Math.max(againMs, 1), 0), 1);
  const lies = LIES_MS / Math.max(againMs, LIES_MS + 1);
  const way = Math.max((ready - lies) / (1 - lies), 0);
  return { up: way * way * (3 - 2 * way), falls: 0, ready };
}

/** „Zbraň ven!“: they stand up along the line, lean back, shoot out in the moment of the blow and go back down (s). */
const RISE_S = 0.45;
const OUT_S = 0.09;
const STAYS_S = 0.5;
const BACK_S = 0.55;

export interface HalberdPose {
  /** 0 = under the ground, 1 = it stands. */
  readonly up: number;
  /** Radians from upright towards where it strikes. */
  readonly lean: number;
}

/** `sinceS` = since they were announced; `struckS` = since the blow, null = not yet. Null = nothing is left to draw. */
export function halberdPose(sinceS: number, struckS: number | null): HalberdPose | null {
  if (struckS === null) {
    const up = Math.min(Math.max(sinceS / RISE_S, 0), 1);
    // The longer it lasts the further they lean back.
    return { up: up * (2 - up), lean: -0.22 * Math.min(sinceS / 1.8, 1) };
  }
  if (struckS >= STAYS_S + BACK_S) return null;
  const out = Math.min(struckS / OUT_S, 1);
  const back = Math.min(Math.max((struckS - STAYS_S) / BACK_S, 0), 1);
  return { up: 1 - back * back, lean: -0.22 + (Math.PI / 2 - 0.02 + 0.22) * out };
}
