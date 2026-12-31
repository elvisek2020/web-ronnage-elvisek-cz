/**
 * M6.2 round 1 dynamic resolution (docs/modules/client-render-world.md "Výkon"): on presets with
 * post-processing the drawing buffer scales between `MIN_SCALE` and 1 to hold the target frame
 * rate. Pure controller (no DOM, no WebGL): feed it frame steps, it answers with a new scale when
 * one is due. Decisions once per window (`WINDOW_S`), down in larger steps than up, so the
 * resolution never oscillates every second and a single slow frame (a tile build, a shader
 * compile) never drops it.
 *
 * M6.7, only for fingers (docs/modules/client-touch.md „Rychlost“): a smaller picture has to help, else the size before it
 * comes back; a picture that stays slow at the smallest size is `strained`; and where the preset leaves pixels of the
 * screen unused, a fast tablet gets some of them (`fit`).
 */
import { isTouchMode } from '../input/touch-mode';

/** Frame rate the controller aims for (fps). */
export const DYNAMIC_RESOLUTION_TARGET_FPS = 55;
/** The rate the numbers of this file are meant for. */
const FULL_FPS = 60;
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

/** So many steps down have to bring so many more frames, or the size before them comes back … */
const TRIAL_STEPS = 2;
const HELPED = 1.03;
/** The way back is the counter-proof: so many more frames at the smaller size than now, and it did help after all. */
const HELPED_AFTER_ALL = 1.1;
/** … and nothing changes for so long (s): something else holds the frames (low power mode, the processor). */
export const QUIET_S = 30;
/** `strained`: so long (s) at the smallest size under so many frames. */
export const STRAINED_S = 20;
export const STRAINED_FPS = 45;
/** What a fast tablet may draw where the preset stops at 1 (px per CSS px). */
export const SHARP_RATIO = 1.25;
/** Above 1: every change makes new buffers, so in few steps, each after so many calm windows of so many frames. */
const SHARP_STEP = 0.125;
const SHARP_WINDOWS = 3;
const SHARP_FPS = 57;
/** A size above 1 that was too much is not tried again for so long (s). */
export const SHARP_AGAIN_S = 1800;

/** Share of 60 pictures a second that is drawn at most; `maxFps` = what the settings allow, null = as many as the screen shows. */
export const paceOf = (maxFps: number | null): number =>
  maxFps === null ? 1 : Math.min(1, maxFps / FULL_FPS);

export class DynamicResolution {
  private scaleValue = 1;
  private elapsed = 0;
  private frames = 0;
  private stalled = false;
  /** Frames and size before the steps down that are on trial. */
  private trial: { readonly fps: number; readonly scale: number; steps: number } | null = null;
  private quietS = 0;
  /** Frames of the window before this one at the same size, null = there was none. */
  private before: number | null = null;
  /** The smaller size that did not seem to help, until the frames at the size before it are known. */
  private doubt: { readonly fps: number; readonly scale: number } | null = null;
  /** What the renderer was told last: `reset` alone draws nothing new. */
  private told = 1;
  /** At the smallest size and slow for this long. */
  private slowS = 0;
  private most = 1;
  /** Share of 60 pictures a second the page draws at most (`util/frame-pace.ts`): every rate here goes with it. */
  private pace = 1;
  /** Windows in a row that are fast enough for more than 1. */
  private calm = 0;
  /** The size above 1 that was too much, and how long that counts. */
  private tooMuch = Infinity;
  private tooMuchS = 0;

  constructor(
    private readonly targetFps: number = DYNAMIC_RESOLUTION_TARGET_FPS,
    private readonly fingers: () => boolean = isTouchMode,
  ) {}

  /** Current scale (MIN_SCALE…1, for fingers more where `fit` finds room). */
  get scale(): number {
    return this.scaleValue;
  }

  /**
   * M6.7: a preset whose pixel ratio ends at `ratioCap`, on a screen of `deviceRatio` px per CSS px. `maxFps` = „Šetřit baterii“: fewer pictures are
   * what the player wants, so they are no reason for a smaller one, and none is ever drawn finer than the preset says.
   */
  fit(ratioCap: number, deviceRatio: number, maxFps: number | null = null): void {
    const finest = maxFps === null ? SHARP_RATIO : 0;
    this.most = Math.max(1, Math.min(finest, deviceRatio) / Math.min(ratioCap, deviceRatio));
    this.pace = paceOf(maxFps);
    this.tooMuch = Infinity;
    this.tooMuchS = 0;
  }

  /** M6.7: the smallest picture has been too slow for a while, so only a lower quality helps. */
  get strained(): boolean {
    return this.slowS >= STRAINED_S;
  }

  /** Back to full resolution, measuring starts over (quality change, resume, photo shot). */
  reset(): void {
    this.scaleValue = 1;
    this.elapsed = 0;
    this.frames = 0;
    this.stalled = false;
    this.trial = null;
    this.quietS = 0;
    this.doubt = null;
    this.before = null;
    this.slowS = 0;
    this.calm = 0;
  }

  /** Nothing is measured now (`framesEased`); the size stays, and the next window begins afterwards. */
  hold(): void {
    this.elapsed = 0;
    this.frames = 0;
    this.stalled = false;
    this.before = null;
  }

  /** One frame of `dtS` seconds; returns the new scale when it changed, otherwise null. */
  push(dtS: number): number | null {
    if (!(dtS > 0)) return null;
    // `reset` after a jump on the map: the size it means is not on the screen yet. A mouse keeps what it had.
    if (this.told !== this.scaleValue && this.fingers()) return (this.told = this.scaleValue);
    if (dtS > STALL_S) this.stalled = true;
    this.elapsed += dtS;
    this.frames++;
    if (this.elapsed < WINDOW_S) return null;
    const seconds = this.elapsed;
    const fps = this.frames / seconds;
    const stalled = this.stalled;
    this.elapsed = 0;
    this.frames = 0;
    this.stalled = false;
    if (stalled) return null;
    const next = this.fingers() ? this.nextForFingers(fps, seconds) : this.next(fps);
    this.before = next === this.scaleValue ? fps : null;
    if (next === this.scaleValue) return null;
    this.scaleValue = next;
    this.told = next;
    return next;
  }

  private next(fps: number): number {
    let next = this.scaleValue;
    const target = this.targetFps * this.pace;
    if (fps < target * DOWN_SHARE) next = this.scaleValue - STEP_DOWN;
    else if (fps > target + UP_MARGIN_FPS * this.pace) next = this.scaleValue + STEP_UP;
    return Math.round(Math.min(1, Math.max(DYNAMIC_RESOLUTION_MIN_SCALE, next)) * 100) / 100;
  }

  private nextForFingers(fps: number, seconds: number): number {
    const { scaleValue: scale } = this;
    const smallest = scale <= DYNAMIC_RESOLUTION_MIN_SCALE;
    this.slowS = smallest && fps < STRAINED_FPS * this.pace ? this.slowS + seconds : 0;
    this.tooMuchS = Math.max(0, this.tooMuchS - seconds);
    this.quietS = Math.max(0, this.quietS - seconds);
    if (this.quietS > 0) return this.doubt ? this.counterProof(this.doubt, fps) : scale;
    if (scale >= 1) {
      const sharper = this.sharper(fps);
      if (sharper !== scale || scale > 1) return sharper;
    }
    const { trial } = this;
    if (trial && (trial.steps >= TRIAL_STEPS || smallest)) {
      this.trial = null;
      if (fps < trial.fps * HELPED) {
        this.quietS = QUIET_S;
        this.doubt = { fps, scale };
        return trial.scale;
      }
    }
    const next = this.next(fps);
    if (next >= scale) this.trial = null;
    else {
      if (!this.trial) {
        // The better of two slow windows: one lost frame of 30 is 3 %, and any size would seem to help after it.
        const { before } = this;
        if (before === null || this.next(before) >= scale) return scale;
        this.trial = { fps: Math.max(fps, before), scale, steps: 0 };
      }
      this.trial.steps += 1;
      // A last crumb of a step could never show whether it helped.
      if (next - DYNAMIC_RESOLUTION_MIN_SCALE < STEP_UP) return DYNAMIC_RESOLUTION_MIN_SCALE;
    }
    return next;
  }

  /** More to draw during the trial (a herd comes) looks as if the smaller picture did not help; the bigger one tells. */
  private counterProof(doubt: NonNullable<typeof this.doubt>, fps: number): number {
    if (this.before === null) return this.scaleValue;
    this.doubt = null;
    if (doubt.fps < Math.max(fps, this.before) * HELPED_AFTER_ALL) return this.scaleValue;
    this.quietS = 0;
    return doubt.scale;
  }

  /** From 1 upwards. A picture that is sharp but not smooth is no gain: the first slow window takes it back. */
  private sharper(fps: number): number {
    const { scaleValue: scale } = this;
    if (scale > 1 && fps < this.targetFps) {
      this.calm = 0;
      this.tooMuch = scale;
      this.tooMuchS = SHARP_AGAIN_S;
      return Math.max(1, scale - SHARP_STEP);
    }
    this.calm = fps >= SHARP_FPS ? this.calm + 1 : 0;
    const next = Math.min(this.most, scale + SHARP_STEP);
    const refused = this.tooMuchS > 0 && next >= this.tooMuch;
    if (this.calm < SHARP_WINDOWS || refused || next <= scale) return scale;
    this.calm = 0;
    return next;
  }
}
