/** Frame-rate independent smoothing of server positions (the server ticks at 10 Hz). */

/** How quickly figures catch up with the latest server position (1/s). */
export const POSITION_SMOOTHING = 12;
/** Beyond this distance (m) a figure jumps instead of sliding (spawn, teleport, rejoin). */
export const SNAP_DISTANCE = 12;

/**
 * Fraction of the remaining distance to cover this frame for exponential smoothing:
 * `1 - e^(-rate * dt)`. Independent of the frame rate; 0 for no time, approaches 1 for long frames.
 */
export function smoothingFactor(dtS: number, rate = POSITION_SMOOTHING): number {
  if (!(dtS > 0)) return 0;
  return 1 - Math.exp(-rate * dtS);
}

/** Signed shortest difference `to - from` wrapped to (-PI, PI]. */
export function angleDelta(from: number, to: number): number {
  const full = Math.PI * 2;
  let delta = (to - from) % full;
  if (delta <= -Math.PI) delta += full;
  if (delta > Math.PI) delta -= full;
  return delta;
}

/** Moves angle `from` towards `to` by fraction `t` along the shorter arc. */
export function lerpAngle(from: number, to: number, t: number): number {
  return from + angleDelta(from, to) * t;
}
