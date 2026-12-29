/**
 * M6.5 (docs/milestones/M6.5.md §3.9 „Stride of the walk“): the step of a person of the world. The clips run by the metres that were
 * really walked, never by the time, so a planted foot stays on its spot at any speed, also backwards.
 *
 * `walk` alone patters above 1.4 m/s, so a little of `run` is mixed in: longer steps, not quicker ones (about two a second).
 */

/** `run` is this part of a cycle ahead of `walk`: then both put the same foot down at the same time. */
export const RUN_AHEAD = 0.82;
/** More of it lifts both feet off the ground: a trot. */
const MOST_RUN = 0.2;
/** Up to this speed `walk` alone (m/s), and how much faster it is at `MOST_RUN`. */
const WALK_MPS = 1.1;
const TO_MOST_RUN_MPS = 0.8;
/**
 * Metres of a whole cycle (two steps) for every 0.05 of `run`, measured on `ual1.glb` by the planted ball of the foot on the
 * two bodies of the people (the middle of both, they differ by 7 % at most); 5.5 % more since their legs are longer (`figure.yaml`).
 */
const CYCLE_M = [1.36, 1.46, 1.6, 1.79, 2.06] as const;

/** Share of `run` at a ground speed (m/s). Pure. */
export function runShare(speedMps: number): number {
  const share = (speedMps - WALK_MPS) / TO_MOST_RUN_MPS;
  return Math.min(1, Math.max(0, share)) * MOST_RUN;
}

/** Metres of one cycle with this share of `run`. Pure. */
export function cycleM(share: number): number {
  const at = (Math.min(MOST_RUN, Math.max(0, share)) / MOST_RUN) * (CYCLE_M.length - 1);
  const low = Math.min(Math.floor(at), CYCLE_M.length - 2);
  const [a, b] = [CYCLE_M[low] as number, CYCLE_M[low + 1] as number];
  return a + (b - a) * (at - low);
}

/** Part of a cycle in [0, 1). */
export const cyclePart = (phase: number): number => phase - Math.floor(phase);
