/** P1: the hour of the sea a run or a test wants. */
import type { ZoneTide } from '@ronnage/content-schema';
import { TIDE_PHASES, tidePeriodMs, type TidePhase } from '@ronnage/shared';

/** 26 December 2026, 0:00 UTC: any day does. */
const DAY_MS = 1_798_243_200_000;

/** World time (ms) `intoS` seconds after the beginning of a part of some tide of our days. */
export function hourOf(clock: ZoneTide, phase: TidePhase, intoS = 0): number {
  let ms = Math.floor(DAY_MS / tidePeriodMs(clock)) * tidePeriodMs(clock);
  for (const each of TIDE_PHASES) {
    if (each === phase) break;
    ms += clock.phases_s[each] * 1000;
  }
  return ms + intoS * 1000;
}
