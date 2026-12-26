/**
 * Drives the `AnimationMixer` of one animated figure from the pure `AnimStateMachine` (M4.3 §7.4).
 * Logical clips map to AnimationClips (character clips come from the shared animation assets,
 * creature clips from the model); missing clips fall back (`run` → `walk`, `hit` and `attack` →
 * none, `death` → none: the figure keeps its pose and the corpse fades). The level of detail
 * decides how often the mixer advances: every frame (`full`) or at 10 Hz.
 */
import {
  type AnimationAction,
  type AnimationClip,
  AnimationMixer,
  LoopOnce,
  LoopRepeat,
  type Object3D,
} from 'three';
import {
  type ActClip,
  AnimStateMachine,
  type AnimOutput,
  type AnimRules,
  type AnimStartOptions,
  type LogicalClip,
} from './anim-state';

/** Reduced animation rate of far or surplus figures (Hz). */
export const REDUCED_ANIMATION_HZ = 10;

export type ClipSet = Partial<Record<LogicalClip, AnimationClip>>;

/** Clips with fallbacks applied (`run` → `walk`). Pure, tested. */
export function withFallbacks(clips: ClipSet): ClipSet {
  const result: ClipSet = { ...clips };
  if (!result.run && result.walk) result.run = result.walk;
  if (!result.walk && result.run) result.walk = result.run;
  return result;
}

/**
 * Accumulates frame steps: `[step, rest]`, step null = do not advance the mixer this frame.
 * Full-rate figures advance every frame (also by 0 s: that applies a fresh pose); reduced ones
 * once the accumulated time reaches 1 / REDUCED_ANIMATION_HZ. Pure, tested.
 */
export function reducedStep(
  accumulatedS: number,
  dtS: number,
  full: boolean,
): [number | null, number] {
  const total = accumulatedS + (Number.isFinite(dtS) ? Math.max(dtS, 0) : 0);
  if (full || total >= 1 / REDUCED_ANIMATION_HZ) return [total, 0];
  return [null, total];
}

/** Clip time for a seek: clamped to [0, duration], Infinity / NaN → the last frame. Pure, tested. */
export function seekTime(startAtS: number, durationS: number): number {
  const duration = Number.isFinite(durationS) ? Math.max(durationS, 0) : 0;
  if (Number.isNaN(startAtS)) return duration;
  return Math.min(Math.max(startAtS, 0), duration);
}

export class Animator {
  readonly machine: AnimStateMachine;
  private readonly mixer: AnimationMixer;
  private readonly clips: ClipSet;
  private readonly actions = new Map<LogicalClip, AnimationAction>();
  private active: AnimationAction | null = null;
  private pendingS = 0;

  /** `start.deadElapsedS`: the figure is already dead (model swap), see `AnimStartOptions`. */
  constructor(root: Object3D, clips: ClipSet, rules: AnimRules, start: AnimStartOptions = {}) {
    this.mixer = new AnimationMixer(root);
    this.clips = withFallbacks(clips);
    this.machine = new AnimStateMachine(rules, (clip) => this.clips[clip]?.duration ?? null, start);
  }

  attack(nowMs: number): void {
    this.machine.attack(nowMs);
  }

  hit(nowMs: number): void {
    this.machine.hit(nowMs);
  }

  /** R2.2 (`AnimStateMachine.act`). */
  act(clip: ActClip, nowMs: number): boolean {
    return this.machine.act(clip, nowMs);
  }

  /** R2.2: goes into a clip and stays there (`loop` = goes round in it), null = lets it go. */
  hold(clip: ActClip | null, nowMs: number, loop = false): void {
    if (clip === null) this.machine.release(nowMs);
    else this.machine.hold(clip, loop);
  }

  /**
   * One frame: runs the state machine and advances the mixer (every frame when `full`, else at
   * REDUCED_ANIMATION_HZ). Returns true when the mixer advanced (pose changed).
   */
  update(
    dtS: number,
    nowMs: number,
    groundSpeedMps: number,
    dead: boolean,
    full: boolean,
  ): boolean {
    const output = this.machine.update(groundSpeedMps, dead, nowMs, dtS);
    if (output) this.apply(output);
    const [step, rest] = reducedStep(this.pendingS, dtS, full || output !== null);
    this.pendingS = rest;
    if (step === null) return false;
    this.mixer.update(step);
    return true;
  }

  dispose(): void {
    this.mixer.stopAllAction();
    for (const action of this.actions.values()) this.mixer.uncacheAction(action.getClip());
    this.actions.clear();
    this.mixer.uncacheRoot(this.mixer.getRoot());
  }

  private action(clip: LogicalClip): AnimationAction | null {
    let action = this.actions.get(clip);
    if (!action) {
      const source = this.clips[clip];
      if (!source) return null;
      action = this.mixer.clipAction(source);
      this.actions.set(clip, action);
    }
    return action;
  }

  private apply(output: AnimOutput): void {
    const next = this.action(output.clip);
    if (!next) return;
    const previous = this.active;
    if (next === previous && !output.restart) {
      // M4.5: same loop at another speed (run clip time scale): no restart, no crossfade.
      next.timeScale = output.timeScale;
      next.setEffectiveTimeScale(output.timeScale);
      return;
    }
    next.enabled = true;
    next.setLoop(output.loop ? LoopRepeat : LoopOnce, Infinity);
    next.clampWhenFinished = !output.loop;
    next.timeScale = output.timeScale;
    next.setEffectiveTimeScale(output.timeScale);
    next.setEffectiveWeight(1);
    if (output.restart || next !== previous) next.reset();
    if (output.startAtS !== undefined)
      next.time = seekTime(output.startAtS, next.getClip().duration);
    next.play();
    if (previous && previous !== next && output.fadeS > 0) {
      next.crossFadeFrom(previous, output.fadeS, false);
    } else if (previous && previous !== next) {
      previous.stop();
    }
    this.active = next;
  }
}
