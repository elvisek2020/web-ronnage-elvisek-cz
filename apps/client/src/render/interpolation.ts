/**
 * Snapshot interpolation of other players (PRD netcode: ~100 ms buffer). Every state change is
 * stamped on receipt; figures are drawn `INTERP_DELAY_MS` in the past, linearly between the two
 * surrounding samples (heading along the shortest arc). When the buffer runs dry a walking
 * figure is extrapolated for at most `MAX_EXTRAPOLATION_MS`. Pure: time is passed in.
 */
import { lerpAngle } from './smoothing';

/** Render delay behind the newest sample (patches arrive every 100 ms at 10 Hz). */
export const INTERP_DELAY_MS = 120;
/** Longest extrapolation past the newest sample before the figure holds still. */
export const MAX_EXTRAPOLATION_MS = 150;
/** A sample this far from the previous one is a jump (spawn, teleport): no sliding across. */
export const INTERP_JUMP_M = 8;
/**
 * R2.2: so is a shorter one that nobody could run in the time between both (a mage steps 8 m aside at once, `blinked`): farther than
 * `INTERP_STEP_M` and faster than `INTERP_JUMP_MPS`. The fastest runs are 27 m/s (super mode) and 18 m/s (a charge);
 * 8 m within `MAX_SAMPLE_GAP_MS` are 32, so the whole step is a jump also when its patch came late.
 */
export const INTERP_STEP_M = 3.5;
export const INTERP_JUMP_MPS = 30;
/**
 * A gap longer than this since the previous sample means the entity stood still (unchanged
 * fields send no patch): the previous sample is re-stamped one patch interval before the new one,
 * so motion starts from rest instead of being compressed into the first step.
 */
export const MAX_SAMPLE_GAP_MS = 250;
/** Nominal patch interval used for re-stamping (server patch rate 10/s). */
export const NOMINAL_PATCH_MS = 100;
/** Samples older than the render time are dropped, but this many are always kept. */
const MIN_KEPT = 2;
/** Upper bound on buffered samples (a stalled render loop cannot grow the buffer). */
const MAX_SAMPLES = 32;

export interface Pose {
  x: number;
  z: number;
  heading: number;
  moving: boolean;
}

export interface Sample extends Pose {
  /** Receipt time in ms (`performance.now()`). */
  tMs: number;
}

export class InterpolationBuffer {
  private samples: Sample[] = [];

  get size(): number {
    return this.samples.length;
  }

  /** Adds a state sample received at `sample.tMs` (non-decreasing times expected). */
  push(sample: Sample): void {
    const last = this.samples.at(-1);
    if (last) {
      const dx = sample.x - last.x;
      const dz = sample.z - last.z;
      const metres = Math.hypot(dx, dz);
      const gapMs = sample.tMs - last.tMs;
      // Whoever stood still sent nothing: it set out within the last patch.
      const walkedMs = gapMs > MAX_SAMPLE_GAP_MS ? NOMINAL_PATCH_MS : Math.max(gapMs, 0);
      const jumped = metres > INTERP_STEP_M && metres > (INTERP_JUMP_MPS * walkedMs) / 1000;
      if (metres > INTERP_JUMP_M || jumped) {
        this.samples = [];
      } else if (gapMs > MAX_SAMPLE_GAP_MS) {
        this.samples = [{ ...last, tMs: sample.tMs - NOMINAL_PATCH_MS }];
      } else if (sample.tMs < last.tMs) {
        // Clock went backwards (should not happen): treat it as simultaneous.
        sample = { ...sample, tMs: last.tMs };
      }
    }
    this.samples.push({ ...sample });
    if (this.samples.length > MAX_SAMPLES)
      this.samples.splice(0, this.samples.length - MAX_SAMPLES);
  }

  clear(): void {
    this.samples = [];
  }

  /** Pose to draw at time `nowMs`; null before the first sample. */
  sample(nowMs: number): Pose | null {
    const samples = this.samples;
    const first = samples[0];
    if (!first) return null;
    const renderMs = nowMs - INTERP_DELAY_MS;
    this.prune(renderMs);

    if (renderMs <= first.tMs || samples.length === 1) {
      return samples.length === 1 ? this.extrapolate(first, null, renderMs) : poseOf(first);
    }
    for (let i = 1; i < samples.length; i++) {
      const b = samples[i] as Sample;
      if (renderMs <= b.tMs) {
        const a = samples[i - 1] as Sample;
        const span = b.tMs - a.tMs;
        const t = span > 0 ? (renderMs - a.tMs) / span : 1;
        return {
          x: a.x + (b.x - a.x) * t,
          z: a.z + (b.z - a.z) * t,
          heading: lerpAngle(a.heading, b.heading, t),
          // Still walking along this segment unless both ends stand.
          moving: a.moving || b.moving,
        };
      }
    }
    const last = samples.at(-1) as Sample;
    return this.extrapolate(last, samples.at(-2) ?? null, renderMs);
  }

  /** Continues the last observed velocity for a short while if the entity was walking. */
  private extrapolate(last: Sample, previous: Sample | null, renderMs: number): Pose {
    const ahead = Math.min(renderMs - last.tMs, MAX_EXTRAPOLATION_MS);
    if (!last.moving || !previous || ahead <= 0) return poseOf(last);
    const span = last.tMs - previous.tMs;
    if (span <= 0) return poseOf(last);
    const t = ahead / span;
    return {
      x: last.x + (last.x - previous.x) * t,
      z: last.z + (last.z - previous.z) * t,
      heading: last.heading,
      moving: true,
    };
  }

  /** Drops samples no longer needed: keeps the last one at or before `renderMs` and all after. */
  private prune(renderMs: number): void {
    let drop = 0;
    while (
      this.samples.length - drop > MIN_KEPT &&
      (this.samples[drop + 1] as Sample).tMs <= renderMs
    ) {
      drop++;
    }
    if (drop > 0) this.samples.splice(0, drop);
  }
}

function poseOf(sample: Sample): Pose {
  return { x: sample.x, z: sample.z, heading: sample.heading, moving: sample.moving };
}
