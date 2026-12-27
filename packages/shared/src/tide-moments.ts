/**
 * P3 to P5 (docs/milestones/T2.md §4): what comes, goes, opens and ends with the tide. Pure questions about `tideAt`; the simulation decides by
 * them, the client shows the same. Without a sea (null) nothing of it is there.
 */
import type { EventChain, SpawnPhase, TideMoment, TideRules, Vec2 } from '@ronnage/content-schema';
import { TIDE_PHASES, tidePeriodMs, waterDepthAt } from './tide';
import type { TideClock, TideGround, TideNow } from './tide';

const msOf = (seconds: number): number => Math.round(seconds * 1000);

/** Whether creatures that come with `from` and leave with `to` are there in this phase. */
export function isBetweenPhases(phase: TideNow['phase'], { from, to }: SpawnPhase): boolean {
  const steps = TIDE_PHASES.length;
  const after = (one: TideNow['phase']): number =>
    (TIDE_PHASES.indexOf(one) - TIDE_PHASES.indexOf(from) + steps) % steps;
  return after(phase) < after(to);
}

/** Since the beginning of the tide, i.e. of its ebb (ms). */
function sinceEbbMs(
  { phases_s }: Pick<TideClock, 'phases_s'>,
  { phase, after_s }: TideMoment,
): number {
  let ms = msOf(after_s);
  for (const one of TIDE_PHASES) {
    if (one === phase) break;
    ms += msOf(phases_s[one]);
  }
  return ms;
}

/** Until this moment of the tide comes next (ms); 0 exactly at it, never negative. */
export function untilMomentMs(clock: TideClock, now: TideNow, moment: TideMoment): number {
  const period = tidePeriodMs(clock);
  const at = sinceEbbMs(clock, { phase: now.phase, after_s: 0 }) + now.sinceMs;
  return (((sinceEbbMs(clock, moment) - at) % period) + period) % period;
}

/** Number of the tide (`TideNow.tide`) in which this moment comes next; exactly at it, this one. */
export const tideOfMoment = (clock: TideClock, now: TideNow, moment: TideMoment): number =>
  sinceEbbMs(clock, moment) >= sinceEbbMs(clock, { phase: now.phase, after_s: 0 }) + now.sinceMs
    ? now.tide
    : now.tide + 1;

/**
 * The same for whoever began to wait `agoMs` ago (less than a whole tide): the tide whose moment came next then, also when it is over meanwhile.
 */
export function tideOfMomentSince(
  clock: TideClock,
  now: TideNow,
  moment: TideMoment,
  agoMs: number,
): number {
  const next = tideOfMoment(clock, now, moment);
  return untilMomentOfTideMs(clock, now, moment, next - 1) + agoMs >= 0 ? next - 1 : next;
}

/** Until this moment of one certain tide (ms); negative once it is over. For what waits for it while the clock may jump past it. */
export function untilMomentOfTideMs(
  clock: TideClock,
  now: TideNow,
  moment: TideMoment,
  tide: number,
): number {
  const at = sinceEbbMs(clock, { phase: now.phase, after_s: 0 }) + now.sinceMs;
  return (tide - now.tide) * tidePeriodMs(clock) + sinceEbbMs(clock, moment) - at;
}

/** Whether a chain may start by itself now (`start_tide`); one without a window always, one with it never without a sea. */
export function mayStartNow(
  { start_tide }: Pick<EventChain, 'start_tide'>,
  now: TideNow | null,
): boolean {
  if (!start_tide) return true;
  if (now?.phase !== start_tide.phase) return false;
  return now.sinceMs >= msOf(start_tide.from_s) && now.sinceMs < msOf(start_tide.to_s);
}

/**
 * Whether its first step may begin again after a restart, `agoMs` after it was last there: inside the window like any start, and later in the same
 * part of the same tide while the whole step still fits in. A step of another tide never: it would be over before the sea it belongs to.
 */
export function mayBeginAgain(
  chain: Pick<EventChain, 'start_tide' | 'start' | 'steps' | 'resume' | 'result_s'>,
  now: TideNow | null,
  agoMs: number,
): boolean {
  if (mayStartNow(chain, now)) return true;
  const { result_s, resume, start, start_tide, steps } = chain;
  if (!start_tide || now?.phase !== start_tide.phase) return false;
  const needsMs = msOf(resume.announce_s + (steps[start]?.duration_s ?? 0) + result_s);
  const from = msOf(start_tide.from_s);
  return now.sinceMs >= from && now.sinceMs >= agoMs && now.leftMs >= needsMs;
}

/** Whether something with `under_water` can be seen and used at a point now. */
export function isUnderWater(
  ground: TideGround,
  clock: TideClock,
  { wade_from_m }: Pick<TideRules, 'wade_from_m'>,
  worldMs: number,
  { x, z }: Vec2,
): boolean {
  return waterDepthAt(ground, clock, worldMs, x, z) >= wade_from_m;
}
