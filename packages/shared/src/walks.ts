/**
 * M6.5 (ADR 0085, docs/milestones/M6.5.md §3.3): where somebody who walks is. A pure function of its route
 * (`bundle.walks`, compiled by content-build) and of the time, so the simulation, the client and the tools agree without
 * a message about places. The server adds two numbers per walker (`WalkerState`): how late it is and since when somebody
 * holds it.
 *
 * Every time gives an answer, also years ahead: whoever comes late, wakes a sleeping tab or reconnects asks once and sees
 * the truth. `atMs` is always the time of the WALKER (`walkerTimeOf`), `worldMs` the epoch time of the server.
 */
import type { WalkLeg, WalkPlan } from '@ronnage/content-schema';

/** A walker turns out of its stop and into it over this time, so nobody snaps round. */
export const WALK_TURN_MS = 600;
/** The heading (never the place) turns at a corner of the path over at most this many metres before and after it. */
const CORNER_M = 0.5;

export interface WalkPose {
  x: number;
  z: number;
  /** Radians, 0 = +Z, a quarter turn = +X. */
  heading: number;
  moving: boolean;
  /** Index of the leg it walks; at a stop the one that brought it there. */
  leg: number;
  /** Id of the stop it stands at, null on the road. */
  stop: string | null;
  /** Metres since the beginning of that leg (step of the figure). */
  walkedM: number;
}

/** What the server knows about a walker beyond its route (`walkers`, `walker_state` of the protocol). */
export interface WalkerState {
  /** How late it is; never negative. */
  readonly delayMs: number;
  /** World time at which somebody stopped it, null = it goes by its timetable. */
  readonly heldAtMs: number | null;
}

type Point = readonly [x: number, z: number];

const mod = (value: number, by: number): number => ((value % by) + by) % by;

/** Angle in (-π, π]. */
function wrapAngle(angle: number): number {
  const turned = mod(angle + Math.PI, 2 * Math.PI) - Math.PI;
  return turned === -Math.PI ? Math.PI : turned;
}

/** From `a` to `b` the shorter way round. */
const turn = (a: number, b: number, share: number): number =>
  wrapAngle(a + wrapAngle(b - a) * Math.min(1, Math.max(0, share)));

const between = (a: Point, b: Point): number => Math.hypot(b[0] - a[0], b[1] - a[1]);

/** Length of a path in metres. */
export function walkLengthM(path: readonly Point[]): number {
  let length = 0;
  for (let i = 1; i < path.length; i++) length += between(path[i - 1] as Point, path[i] as Point);
  return length;
}

interface Piece {
  readonly from: Point;
  readonly to: Point;
  readonly length: number;
  readonly heading: number;
}

const piecesOf = (path: readonly Point[]): Piece[] =>
  path.slice(1).flatMap((to, i) => {
    const from = path[i] as Point;
    const length = between(from, to);
    return length === 0
      ? []
      : [{ from, to, length, heading: Math.atan2(to[0] - from[0], to[1] - from[1]) }];
  });

/** Half the way over which a corner between two pieces is rounded. */
const roundedM = (a: Piece, b: Piece): number => Math.min(CORNER_M, a.length / 2, b.length / 2);

/** Place `along` metres from the start (clamped to both ends) and the direction of the walk there. */
function pointOn(path: readonly Point[], along: number): { x: number; z: number; heading: number } {
  const pieces = piecesOf(path);
  let left = Math.max(0, along);
  let i = 0;
  while (i < pieces.length - 1 && left > (pieces[i] as Piece).length) {
    left -= (pieces[i] as Piece).length;
    i++;
  }
  const piece = pieces[i];
  if (!piece) {
    const [x, z] = path[0] as Point;
    return { x, z, heading: 0 };
  }
  const { from, to, length } = piece;
  left = Math.min(left, length);
  const x = from[0] + ((to[0] - from[0]) * left) / length;
  const z = from[1] + ((to[1] - from[1]) * left) / length;
  const [before, after] = [pieces[i - 1], pieces[i + 1]];
  let { heading } = piece;
  if (before && left < roundedM(before, piece)) {
    heading = turn(before.heading, heading, 0.5 + left / (2 * roundedM(before, piece)));
  } else if (after && length - left < roundedM(piece, after)) {
    const share = 0.5 - (length - left) / (2 * roundedM(piece, after));
    heading = turn(heading, after.heading, share);
  }
  return { x, z, heading };
}

/** The leg that runs or ran last at `atMs`, and how long ago it began. */
function legAt(plan: WalkPlan, atMs: number): { index: number; leg: WalkLeg; sinceMs: number } {
  const time = mod(Number.isFinite(atMs) ? atMs : 0, plan.cycle_ms);
  let index = plan.legs.length - 1;
  while (index >= 0 && (plan.legs[index] as WalkLeg).depart_ms > time) index--;
  // Before the first departure of the day: the last leg of the day before.
  const yesterday = index < 0;
  if (yesterday) index = plan.legs.length - 1;
  const leg = plan.legs[index] as WalkLeg;
  return { index, leg, sinceMs: time - leg.depart_ms + (yesterday ? plan.cycle_ms : 0) };
}

const stopHeading = (plan: WalkPlan, id: string): number =>
  plan.stops.find((stop) => stop.id === id)?.heading ?? 0;

/** Where the walker is at its own time `atMs`. */
export function walkPoseAt(plan: WalkPlan, atMs: number): WalkPose {
  const { index, leg, sinceMs } = legAt(plan, atMs);
  const length = walkLengthM(leg.path);
  const duration = leg.arrive_ms - leg.depart_ms;
  if (sinceMs >= duration) {
    const [x, z] = leg.path.at(-1) as Point;
    const heading = stopHeading(plan, leg.to);
    return { x, z, heading, moving: false, leg: index, stop: leg.to, walkedM: length };
  }
  const walkedM = (length * sinceMs) / duration;
  const pose = pointOn(leg.path, walkedM);
  const { x, z } = pose;
  const turnMs = Math.min(WALK_TURN_MS, duration / 2);
  const turnM = (length * turnMs) / duration;
  let { heading } = pose;
  if (sinceMs < turnMs) {
    const out = pointOn(leg.path, turnM).heading;
    heading = turn(stopHeading(plan, leg.from), out, sinceMs / turnMs);
  } else if (duration - sinceMs < turnMs) {
    const into = pointOn(leg.path, length - turnM).heading;
    heading = turn(into, stopHeading(plan, leg.to), 1 - (duration - sinceMs) / turnMs);
  }
  return { x, z, heading, moving: true, leg: index, stop: null, walkedM };
}

/** The time of a walker: the world time without its lateness; it stands still while somebody holds it. */
export function walkerTimeOf(state: WalkerState, worldMs: number): number {
  return (state.heldAtMs ?? worldMs) - state.delayMs;
}

/** `walkPoseAt` of a walker with its state; whoever is held stands. */
export function walkerPoseAt(plan: WalkPlan, state: WalkerState, worldMs: number): WalkPose {
  const pose = walkPoseAt(plan, walkerTimeOf(state, worldMs));
  return state.heldAtMs === null ? pose : { ...pose, moving: false };
}

/** Milliseconds until the walker sets off from its stop, 0 on the road. */
export function stayLeftMs(plan: WalkPlan, atMs: number): number {
  const { index, leg, sinceMs } = legAt(plan, atMs);
  if (sinceMs < leg.arrive_ms - leg.depart_ms) return 0;
  const last = index === plan.legs.length - 1;
  const next = plan.legs[last ? 0 : index + 1] as WalkLeg;
  return next.depart_ms + (last ? plan.cycle_ms : 0) - leg.depart_ms - sinceMs;
}

/**
 * New `delayMs` of a walker who has just reached a stop: the stay gets shorter by the lateness, but never below
 * `plan.min_stay_ms`. Both times lie in the same stay, so nothing moves on the screen. Unchanged on the road and while
 * somebody holds it; asking again during the stay changes nothing. Somebody who is early (the clock went back) stays so.
 */
export function catchUp(plan: WalkPlan, state: WalkerState, worldMs: number): number {
  if (state.heldAtMs !== null) return state.delayMs;
  const spare = stayLeftMs(plan, walkerTimeOf(state, worldMs)) - plan.min_stay_ms;
  return state.delayMs - Math.max(0, Math.min(state.delayMs, spare));
}

/**
 * Who walks `behindM` metres behind on the same path: at a stop it waits on the way that led there, and it follows out of
 * the stop over the same point. `moving` and `walkedM` are those of the walker. No leg is shorter than `behindM`
 * (`WALK_MIN_LEG_M` of content-build), so it is never more than one leg behind.
 */
export function companionPoseAt(plan: WalkPlan, atMs: number, behindM: number): WalkPose {
  const pose = walkPoseAt(plan, atMs);
  const { path } = plan.legs[pose.leg] as WalkLeg;
  const before = (plan.legs[pose.leg === 0 ? plan.legs.length - 1 : pose.leg - 1] as WalkLeg).path;
  const beforeLength = walkLengthM(before);
  const along = pose.walkedM - Math.max(0, behindM);
  const place = along >= 0 ? pointOn(path, along) : pointOn(before, beforeLength + along);
  // Round the stop it turns slowly from the way in to the way out.
  const [last, first] = [piecesOf(before).at(-1), piecesOf(path)[0]];
  const near = last && first ? roundedM(last, first) : 0;
  const heading =
    last && first && Math.abs(along) < near
      ? turn(last.heading, first.heading, (along + near) / (2 * near))
      : place.heading;
  return { ...pose, x: place.x, z: place.z, heading };
}
