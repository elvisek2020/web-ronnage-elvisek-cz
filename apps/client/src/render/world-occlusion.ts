/**
 * M6.2 round 1: opaque full-screen overlays (the world atlas) tell the renderer that the 3D world
 * is hidden, so it draws at most `OCCLUDED_FPS` frames per second behind them instead of full
 * speed. A counter of open occluders: every `occludeWorld()` returns its own release function
 * (calling it twice is harmless).
 */

/** Frames per second of the world behind an opaque overlay. */
export const OCCLUDED_FPS = 5;

let occluders = 0;

/** Marks the world as hidden until the returned function is called. */
export function occludeWorld(): () => void {
  occluders++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    occluders = Math.max(0, occluders - 1);
  };
}

/** True while at least one opaque overlay covers the world. */
export function worldOccluded(): boolean {
  return occluders > 0;
}
