/**
 * M6.2 round 1 dynamic resolution (docs/modules/client-render-world.md "Výkon"): on presets with
 * post-processing the drawing buffer scales between `MIN_SCALE` and 1 to hold the target frame
 * rate. Pure controller (no DOM, no WebGL): feed it frame steps, it answers with a new scale when
 * one is due. Decisions once per window (`WINDOW_S`), down in larger steps than up, so the
 * resolution never oscillates every second and a single slow frame (a tile build, a shader
 * compile) never drops it.
 */

/** Frame rate the controller aims for (fps). */
export const DYNAMIC_RESOLUTION_TARGET_FPS = 55;
/** Smallest drawing-buffer scale (share of the preset's pixel ratio). */
export const DYNAMIC_RESOLUTION_MIN_SCALE = 0.75;
/** Length of one measuring window (s). */
const WINDOW_S = 1;
/** Steps of the scale per window. */
const STEP_DOWN = 0.08;
const STEP_UP = 0.04;
/** Rise again only when the frame rate is clearly above the target (fps). */
const UP_MARGIN_FPS = 3;
/** Drop only below this share of the target (hysteresis against vsync jitter). */
const DOWN_SHARE = 0.92;
/** Windows with a frame longer than this are skipped (stalls, background tabs) (s). */
const STALL_S = 0.2;

export class DynamicResolution {
  private scaleValue = 1;
  private elapsed = 0;
  private frames = 0;
  private stalled = false;

  constructor(private readonly targetFps: number = DYNAMIC_RESOLUTION_TARGET_FPS) {}

  /** Current scale (MIN_SCALE…1). */
  get scale(): number {
    return this.scaleValue;
  }

  /** Back to full resolution, measuring starts over (quality change, resume, photo shot). */
  reset(): void {
    this.scaleValue = 1;
    this.elapsed = 0;
    this.frames = 0;
    this.stalled = false;
  }

  /** One frame of `dtS` seconds; returns the new scale when it changed, otherwise null. */
  push(dtS: number): number | null {
    if (!(dtS > 0)) return null;
    if (dtS > STALL_S) this.stalled = true;
    this.elapsed += dtS;
    this.frames++;
    if (this.elapsed < WINDOW_S) return null;
    const fps = this.frames / this.elapsed;
    const stalled = this.stalled;
    this.elapsed = 0;
    this.frames = 0;
    this.stalled = false;
    if (stalled) return null;
    let next = this.scaleValue;
    if (fps < this.targetFps * DOWN_SHARE) next = this.scaleValue - STEP_DOWN;
    else if (fps > this.targetFps + UP_MARGIN_FPS) next = this.scaleValue + STEP_UP;
    next = Math.round(Math.min(1, Math.max(DYNAMIC_RESOLUTION_MIN_SCALE, next)) * 100) / 100;
    if (next === this.scaleValue) return null;
    this.scaleValue = next;
    return next;
  }
}
