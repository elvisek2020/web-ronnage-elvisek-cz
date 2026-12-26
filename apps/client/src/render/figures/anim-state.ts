/**
 * Pure animation state machine of an animated figure (M4.3 §7.4), shared by players and
 * creatures. Inputs per frame: the drawn ground speed, the `dead` flag and the time; events:
 * `attack` (the figure is the `src` of a combat event), `hit` (it is the `dst` of a non-miss).
 *
 * - base loop: idle | walk | run by the (smoothed) ground speed, ±10 % hysteresis;
 * - one-shots: attack (sped up to fit the attack interval) > hit (never interrupts an attack);
 *   both crossfade back to the base loop when the clip is done;
 * - terminal: death (clamped on the last frame) until `dead` turns false (respawn → idle).
 * - M4.5: the `run` loop plays faster or slower with the ground speed
 *   (`clamp(speed / runClipSpeedMps, 0.75, 1.8)`; M4.8.1 raised the cap from 1.6 to 9 / 5 for
 *   the 9 m/s run); a change of more than 0.05 emits a time-scale update of the same clip (no
 *   restart, no crossfade);
 * - R2.2: `act:<name>` = clips only some figures have (a cast, the blow of one skill): played once, or gone into and held until
 *   they are let go.
 *
 * `update` returns an output only when the animator has to change something.
 */

/** R2.2: a clip by a name of its own (`CharacterLook.acts`). */
export type ActClip = `act:${string}`;
export type LogicalClip = 'idle' | 'walk' | 'run' | 'attack' | 'hit' | 'death' | ActClip;

export interface AnimOutput {
  readonly clip: LogicalClip;
  readonly loop: boolean;
  /** Crossfade duration from the previous clip (s). */
  readonly fadeS: number;
  readonly timeScale: number;
  /** Start the clip from the beginning (one-shots, also when the same one-shot retriggers). */
  readonly restart: boolean;
  /**
   * Seek this far into the clip (s) after the restart; Infinity = the last frame. Set only when
   * a figure swaps its model in while already dead (the corpse must not get up and fall again).
   */
  readonly startAtS?: number;
}

export interface AnimStartOptions {
  /**
   * The figure is already dead when the machine is created (model swap): seconds since death,
   * Infinity when unknown. null / undefined = start alive.
   */
  readonly deadElapsedS?: number | null;
}

export interface AnimRules {
  readonly runSpeedMps: number;
  readonly idleSpeedMps: number;
  readonly crossfadeS: number;
  readonly attackMaxSpeedup: number;
  /**
   * M4.5: ground speed (m/s) at which the run clip plays at its authored speed
   * (`run_clip_speed_mps`); null/absent = the run clip always plays at 1×.
   */
  readonly runClipSpeedMps?: number | null;
}

/** Clip lengths (s) of the clips the figure has; none = the clip is missing. */
export type ClipLengths = (clip: LogicalClip) => number | null | undefined;

/** Hysteresis band around the speed thresholds (±10 %). */
export const SPEED_HYSTERESIS = 0.1;
/** Attack events further apart than this do not speed the clip up (ms). */
export const ATTACK_INTERVAL_WINDOW_MS = 3000;
/** The sped-up attack fills this share of the interval. */
export const ATTACK_FILL = 0.9;
/** Ground speed smoothing rate (1/s): interpolated poses are noisy frame to frame. */
export const SPEED_SMOOTHING_RATE = 10;

type Base = 'idle' | 'walk' | 'run';

/** M4.5: bounds of the run clip time scale and the change that re-emits it. */
export const RUN_CLIP_SCALE_MIN = 0.75;
export const RUN_CLIP_SCALE_MAX = 1.8;
export const RUN_CLIP_SCALE_STEP = 0.05;

/** Time scale of the run loop at a ground speed (pure, tested); 1 without a reference speed. */
export function runClipTimeScale(
  speedMps: number,
  runClipSpeedMps: number | null | undefined,
): number {
  if (!runClipSpeedMps || !(runClipSpeedMps > 0) || !Number.isFinite(speedMps)) return 1;
  return Math.min(Math.max(speedMps / runClipSpeedMps, RUN_CLIP_SCALE_MIN), RUN_CLIP_SCALE_MAX);
}

/**
 * Seconds since death of a figure whose model swaps in now: null while alive, Infinity when the
 * death time or the current time is unknown (the corpse then lies still). Pure, tested.
 */
export function deadElapsedS(
  dead: boolean,
  deadSinceMs: number | null,
  nowMs: number | null,
): number | null {
  if (!dead) return null;
  if (deadSinceMs === null || nowMs === null) return Number.POSITIVE_INFINITY;
  const elapsed = (nowMs - deadSinceMs) / 1000;
  return Number.isFinite(elapsed) ? Math.max(elapsed, 0) : Number.POSITIVE_INFINITY;
}

/** Next base loop for a speed with hysteresis (pure, tested). */
export function nextBase(
  current: Base,
  speedMps: number,
  rules: Pick<AnimRules, 'runSpeedMps' | 'idleSpeedMps'>,
  hasRun = true,
): Base {
  const up = 1 + SPEED_HYSTERESIS;
  const down = 1 - SPEED_HYSTERESIS;
  const speed = Number.isFinite(speedMps) ? Math.max(speedMps, 0) : 0;
  const idleIn = rules.idleSpeedMps * down;
  const idleOut = rules.idleSpeedMps * up;
  const runIn = rules.runSpeedMps * up;
  const runOut = rules.runSpeedMps * down;
  let next: Base = current;
  if (current === 'idle') {
    if (speed >= runIn) next = 'run';
    else if (speed >= idleOut) next = 'walk';
  } else if (current === 'walk') {
    if (speed < idleIn) next = 'idle';
    else if (speed >= runIn) next = 'run';
  } else {
    if (speed < idleIn) next = 'idle';
    else if (speed < runOut) next = 'walk';
  }
  return next === 'run' && !hasRun ? 'walk' : next;
}

/** Playback speed of an attack clip for the interval since the previous attack (pure, tested). */
export function attackTimeScale(
  clipLengthS: number,
  intervalMs: number | null,
  maxSpeedup: number,
): number {
  if (intervalMs === null || !(intervalMs > 0) || intervalMs >= ATTACK_INTERVAL_WINDOW_MS) return 1;
  if (!(clipLengthS > 0)) return 1;
  const wanted = clipLengthS / (ATTACK_FILL * (intervalMs / 1000));
  return Math.min(Math.max(wanted, 1), Math.max(maxSpeedup, 1));
}

interface OneShot {
  clip: LogicalClip;
  /** Infinity = held (`hold`). */
  untilMs: number;
}

export class AnimStateMachine {
  private base: Base = 'idle';
  private oneShot: OneShot | null = null;
  private dead = false;
  private speed = 0;
  private lastAttackMs: number | null = null;
  private pending: AnimOutput | null;
  private current: LogicalClip = 'idle';
  /** Time scale the base loop plays at (M4.5: varies only for `run`). */
  private baseScale = 1;

  constructor(
    private readonly rules: AnimRules,
    private readonly lengths: ClipLengths,
    start: AnimStartOptions = {},
  ) {
    const elapsed = start.deadElapsedS;
    if (elapsed === null || elapsed === undefined) {
      this.pending = { clip: 'idle', loop: true, fadeS: 0, timeScale: 1, restart: true };
      return;
    }
    // Swapped in after death: continue the fall where it is (or lie still), no crossfade.
    this.dead = true;
    this.pending =
      this.lengthOf('death') === null
        ? { clip: 'idle', loop: true, fadeS: 0, timeScale: 1, restart: true }
        : {
            clip: 'death',
            loop: false,
            fadeS: 0,
            timeScale: 1,
            restart: true,
            startAtS: elapsed >= 0 ? elapsed : Number.POSITIVE_INFINITY,
          };
  }

  private lengthOf(clip: LogicalClip): number | null {
    return this.lengths(clip) ?? null;
  }

  /** The clip currently playing (after the last `update`). */
  get clip(): LogicalClip {
    return this.current;
  }

  /** The figure attacked (combat event `src`). */
  attack(nowMs: number): void {
    const interval = this.lastAttackMs === null ? null : nowMs - this.lastAttackMs;
    this.lastAttackMs = nowMs;
    if (this.dead) return;
    const length = this.lengthOf('attack');
    if (length === null) return;
    const timeScale = attackTimeScale(length, interval, this.rules.attackMaxSpeedup);
    this.oneShot = { clip: 'attack', untilMs: nowMs + (length / timeScale) * 1000 };
    this.pending = {
      clip: 'attack',
      loop: false,
      fadeS: Math.min(this.rules.crossfadeS, 0.1),
      timeScale,
      restart: true,
    };
  }

  /** R2.2: plays a clip of its own once, instead of whatever goes on. False = the figure has no such clip. */
  act(clip: ActClip, nowMs: number): boolean {
    const length = this.lengthOf(clip);
    if (this.dead || length === null) return false;
    this.play(clip, nowMs + length * 1000);
    return true;
  }

  /** R2.2: goes into a clip and stays at its end, or goes round in it, until `release` or the next act. */
  hold(clip: ActClip, loop = false): boolean {
    if (this.dead || this.lengthOf(clip) === null) return false;
    if (this.oneShot?.clip !== clip || this.oneShot.untilMs !== Infinity)
      this.play(clip, Infinity, loop);
    return true;
  }

  /** What was held is over. */
  release(nowMs: number): void {
    if (this.oneShot?.untilMs === Infinity) this.oneShot.untilMs = nowMs;
  }

  private play(clip: ActClip, untilMs: number, loop = false): void {
    this.oneShot = { clip, untilMs };
    const fadeS = Math.min(this.rules.crossfadeS, 0.12);
    this.pending = { clip, loop, fadeS, timeScale: 1, restart: true };
  }

  /** The figure was hit (combat event `dst`, not a miss); never interrupts an attack or an act. */
  hit(nowMs: number): void {
    if (this.dead) return;
    if (this.oneShot && this.oneShot.clip !== 'hit' && nowMs < this.oneShot.untilMs) return;
    const length = this.lengthOf('hit');
    if (length === null) return;
    this.oneShot = { clip: 'hit', untilMs: nowMs + length * 1000 };
    this.pending = {
      clip: 'hit',
      loop: false,
      fadeS: Math.min(this.rules.crossfadeS, 0.08),
      timeScale: 1,
      restart: true,
    };
  }

  /**
   * One frame: `groundSpeedMps` is the drawn speed this frame, `dtS` the frame step (speed
   * smoothing). Returns what the animator must change, or null.
   */
  update(groundSpeedMps: number, dead: boolean, nowMs: number, dtS = 0): AnimOutput | null {
    const k = dtS > 0 ? 1 - Math.exp(-SPEED_SMOOTHING_RATE * Math.min(dtS, 0.25)) : 1;
    const measured = Number.isFinite(groundSpeedMps) ? Math.max(groundSpeedMps, 0) : 0;
    this.speed += (measured - this.speed) * k;

    if (dead !== this.dead) {
      this.dead = dead;
      this.oneShot = null;
      if (dead) {
        this.pending =
          this.lengthOf('death') === null
            ? null
            : {
                clip: 'death',
                loop: false,
                fadeS: this.rules.crossfadeS,
                timeScale: 1,
                restart: true,
              };
        if (this.pending) return this.emit();
        return null;
      }
      // Respawn: back on the feet at once.
      this.base = 'idle';
      this.speed = 0;
      this.pending = { clip: 'idle', loop: true, fadeS: 0, timeScale: 1, restart: true };
      return this.emit();
    }
    if (this.dead) return this.pending ? this.emit() : null;

    const base = nextBase(this.base, this.speed, this.rules, this.lengthOf('run') !== null);
    const baseChanged = base !== this.base;
    this.base = base;

    if (this.pending) return this.emit();
    if (this.oneShot) {
      if (nowMs < this.oneShot.untilMs) return null;
      this.oneShot = null;
      return this.emitBase(this.rules.crossfadeS);
    }
    if (baseChanged) return this.emitBase(this.rules.crossfadeS);
    if (this.base === 'run' && this.current === 'run') {
      const scale = runClipTimeScale(this.speed, this.rules.runClipSpeedMps);
      if (Math.abs(scale - this.baseScale) > RUN_CLIP_SCALE_STEP) {
        this.baseScale = scale;
        this.pending = { clip: 'run', loop: true, fadeS: 0, timeScale: scale, restart: false };
        return this.emit();
      }
    }
    return null;
  }

  private emitBase(fadeS: number): AnimOutput | null {
    this.baseScale =
      this.base === 'run' ? runClipTimeScale(this.speed, this.rules.runClipSpeedMps) : 1;
    this.pending = {
      clip: this.base,
      loop: true,
      fadeS,
      timeScale: this.baseScale,
      restart: false,
    };
    return this.emit();
  }

  private emit(): AnimOutput | null {
    const output = this.pending;
    this.pending = null;
    if (output) this.current = output.clip;
    return output;
  }
}
