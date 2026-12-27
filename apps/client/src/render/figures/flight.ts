/**
 * R2.2 (docs/milestones/R2.md §14.3): a beaten person of `defeat: flee` is only drawn running away. The server says `dead` as ever and
 * keeps the body where it fell, with its loot; here is the way the picture takes. Pure: time and the free ground are passed in.
 */
import type { PeopleVisuals } from '@ronnage/content-schema';
import { lerpAngle } from '../smoothing';

export type FlightRules = PeopleVisuals['flight'];
/** What the way itself needs: also for a crab that leaves its house (`tenant-figure.ts`). */
export type RunRules = Pick<FlightRules, 'run_s' | 'speed_mps' | 'tear_s'>;
export type Walkable = (x: number, z: number) => boolean;

/** Away from whom it fought, then more and more to the sides (radians). */
const TURNS = [0, 35, 70, 105, 140].map((deg) => (deg * Math.PI) / 180);
/** The ground is looked at in steps of this length (m), shorter than a cell of the map. */
const PROBE_M = 0.4;
/** Until it runs at full speed (s), and until it has turned round (s). */
const START_S = 0.3;
const TURN_S = 0.24;

export interface FlightPlan {
  /** Where it looked when it was beaten, and where it runs. */
  readonly from: number;
  readonly heading: number;
  /** Free ground that way. */
  readonly metres: number;
}

export interface FlightPose {
  /** Metres run, and in which direction. */
  readonly metres: number;
  readonly way: number;
  /** Where it looks: it turns round first. */
  readonly heading: number;
}

/** Metres run after so long, if nothing is in the way. */
function runMetres(seconds: number, { speed_mps, run_s }: RunRules): number {
  const s = Math.min(Math.max(seconds, 0), run_s);
  return s < START_S ? (speed_mps * s * s) / (2 * START_S) : speed_mps * (s - START_S / 2);
}

/** Free metres from a point in a direction, at most `metres`. */
function freeMetres(
  x: number,
  z: number,
  heading: number,
  metres: number,
  walkable: Walkable,
): number {
  for (let m = PROBE_M; m <= metres; m += PROBE_M) {
    if (!walkable(x + Math.sin(heading) * m, z + Math.cos(heading) * m)) return m - PROBE_M;
  }
  return metres;
}

/** Who is beaten: where it stands and looks, and where whoever struck it stands. */
export interface Beaten {
  readonly x: number;
  readonly z: number;
  readonly heading: number;
  /** None = the one it looks at. In the middle of a cast it does not turn, so he may be behind it. */
  readonly enemy?: { readonly x: number; readonly z: number } | null;
}

/** Nearer than this (m) there is no direction from one to the other. */
const UPON_M = 0.1;

function awayFrom({ x, z, heading, enemy }: Beaten): number {
  const [dx, dz] = enemy ? [x - enemy.x, z - enemy.z] : [0, 0];
  return Math.hypot(dx, dz) < UPON_M ? heading + Math.PI : Math.atan2(dx, dz);
}

/** What a metre is worth after such a turn: all of it straight away from the enemy, next to nothing towards him. */
const worthOf = (turn: number): number => (1 + Math.cos(turn)) / 2;

/**
 * The way of whoever is beaten: straight away from its enemy when the ground is free, else the best of how far and how little it turns: past
 * the one who struck it runs only when there is hardly another way. `side` = to which side it turns first. Without a map everything is free.
 */
export function planFlight(
  at: Beaten,
  rules: RunRules,
  walkable: Walkable | null,
  side: 1 | -1 = 1,
): FlightPlan {
  const whole = runMetres(rules.run_s, rules);
  const away = awayFrom(at);
  let best: FlightPlan = { from: at.heading, heading: away, metres: 0 };
  let worth = 0;
  for (const turn of TURNS) {
    for (const sign of turn === 0 ? [1] : [side, -side]) {
      const heading = away + turn * sign;
      const metres = walkable ? freeMetres(at.x, at.z, heading, whole, walkable) : whole;
      const own = metres * worthOf(turn);
      if (own <= worth) continue;
      worth = own;
      best = { from: at.heading, heading, metres };
    }
  }
  return best;
}

/** Where it is so long after it was beaten. */
export function flightPose(plan: FlightPlan, rules: RunRules, seconds: number): FlightPose {
  const running = seconds - rules.tear_s;
  return {
    metres: Math.min(runMetres(running, rules), plan.metres),
    way: plan.heading,
    heading: lerpAngle(
      plan.from,
      plan.heading,
      Math.min(Math.max(running + TURN_S / 2, 0) / TURN_S, 1),
    ),
  };
}

/** The smoke bursts (s after it was beaten), and the figure is gone. */
export const smokeAtS = ({ tear_s, run_s, smoke_s }: FlightRules): number =>
  tear_s + run_s - smoke_s;
export const goneAtS = ({ tear_s, run_s }: Pick<RunRules, 'run_s' | 'tear_s'>): number =>
  tear_s + run_s;
