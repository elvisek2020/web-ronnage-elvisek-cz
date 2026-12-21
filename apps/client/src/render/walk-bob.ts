/** Walk animation of player figures: a bounce whose phase advances with the distance walked. */

/** Peak height of the walk bob (m): `y = |sin(phase)| * BOB_HEIGHT_M`. */
export const BOB_HEIGHT_M = 0.08;
/** Distance walked per bounce (one step), in metres. */
export const BOB_STEP_M = 0.8;

/** Walk bob offset for a bob phase and a fade amount in [0, 1] (0 = standing still). */
export function bobOffset(phase: number, amount: number): number {
  return Math.abs(Math.sin(phase)) * BOB_HEIGHT_M * amount;
}

/** Phase advance (radians) for a walked distance: one bounce (π) per `BOB_STEP_M`. */
export function bobPhaseStep(distanceM: number): number {
  return (distanceM / BOB_STEP_M) * Math.PI;
}
