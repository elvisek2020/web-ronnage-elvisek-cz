/** P5: the moments of the lights over the sea: how a boat rows out to hang one, and the answer from the fog. Pure. */

interface Ground {
  readonly x: number;
  readonly z: number;
}

/** From the pier of Brodec to the place of a new lamp (s). */
export const ROW_S = 20;

/** Where the boat is so long after it put off, and where it heads to (radians, 0 = +z). */
export function rowAt(
  from: Ground,
  to: Ground,
  seconds: number,
): Ground & { readonly heading: number } {
  const t = Math.min(Math.max(seconds / ROW_S, 0), 1);
  const share = t * t * (3 - 2 * t);
  return {
    x: from.x + (to.x - from.x) * share,
    z: from.z + (to.z - from.z) * share,
    heading: Math.atan2(to.x - from.x, to.z - from.z),
  };
}

/** Short, long, short: when each begins and ends (ms). */
const FLASHES = [
  [0, 500],
  [1_100, 2_600],
  [3_200, 3_700],
] as const;
const EDGE_MS = 160;
export const ANSWER_MS = 4_000;

/** Strength of the light in the fog so long after it began; null = it is over. */
export function answerAt(ms: number): number | null {
  if (ms < 0 || ms > ANSWER_MS) return null;
  for (const [from, to] of FLASHES) {
    if (ms < from || ms > to) continue;
    return Math.min(1, (ms - from) / EDGE_MS, (to - ms) / EDGE_MS);
  }
  return 0;
}

/** Whether the evening has just begun: the lamps came over this level since the last look. */
export const EVENING_LEVEL = 0.55;
export const eveningBegan = (before: number | null, now: number): boolean =>
  before !== null && before < EVENING_LEVEL && now >= EVENING_LEVEL;
