/**
 * M4.15 (docs/milestones/M4.15.md §5.2, §5.4): when may the loading screen or the travel veil go
 * away? Pure state machine fed once per frame by the world view:
 *
 * `build` – the scene around the own character is not complete: nothing is drawn;
 * `compile` – everything is there, the shaders are being compiled;
 * `draw` – frames are drawn behind the cover (shadow map, textures, the first real draw calls);
 * `done` – `outcome` says whether it was complete (`ready`) or the time ran out (`timeout`).
 *
 * The time counts from the first frame with an own character and only while frames run, so a hidden
 * tab does not open an unfinished world. After a timeout one frame is still drawn first.
 */
export type ReadinessPhase = 'build' | 'compile' | 'draw' | 'done';
export type ReadinessOutcome = 'ready' | 'timeout';

/** Longest wait after the own character is known (s): entering the world. */
export const READY_MAX_S = 15;
/** Longest wait after a jump to another place (s). */
export const RELOCATE_MAX_S = 4;
/** Frames drawn behind the cover before it goes away. */
export const READY_FRAMES = 2;
/** Longest step counted for one frame (s): a tab that was hidden goes on where it stopped. */
const MAX_STEP_S = 1;

export interface ReadinessFrame {
  readonly dtS: number;
  /** The own character stands in the scene and the scene itself is known (map or placeholder). */
  readonly placed: boolean;
  /** Pieces still to build around the character (terrain tiles, vegetation sectors). */
  readonly pieces: number;
  /** Files the picture near the character waits for. */
  readonly files: number;
  /** The own figure has its final body. */
  readonly figure: boolean;
}

export class WorldReadiness {
  private phaseValue: ReadinessPhase = 'build';
  private outcomeValue: ReadinessOutcome = 'ready';
  private elapsedS = 0;
  private framesLeft = READY_FRAMES;
  private most = 0;
  private shareValue = 0;

  constructor(private readonly maxS: number = READY_MAX_S) {}

  get phase(): ReadinessPhase {
    return this.phaseValue;
  }

  get outcome(): ReadinessOutcome {
    return this.outcomeValue;
  }

  /** Finished share of the scene, 0–1, never falling. */
  get share(): number {
    return this.phaseValue === 'build' ? this.shareValue : 1;
  }

  /** One frame; returns the phase after it. */
  frame(input: ReadinessFrame): ReadinessPhase {
    if (this.phaseValue === 'draw' || this.phaseValue === 'done') return this.phaseValue;
    if (!input.placed) return this.phaseValue;
    this.elapsedS += Math.min(Math.max(input.dtS, 0), MAX_STEP_S);
    const left = input.pieces + input.files + (input.figure ? 0 : 1);
    this.most = Math.max(this.most, left);
    if (this.most > 0) this.shareValue = Math.max(this.shareValue, 1 - left / this.most);
    if (this.elapsedS >= this.maxS) {
      this.outcomeValue = 'timeout';
      this.phaseValue = 'draw';
      this.framesLeft = 1;
    } else if (this.phaseValue === 'build' && left === 0) {
      this.phaseValue = 'compile';
    }
    return this.phaseValue;
  }

  /** The shaders are compiled (or the compilation gave up). */
  compiled(): void {
    if (this.phaseValue === 'compile') this.phaseValue = 'draw';
  }

  /** A frame was drawn behind the cover. */
  drew(): ReadinessPhase {
    if (this.phaseValue === 'draw' && --this.framesLeft <= 0) this.phaseValue = 'done';
    return this.phaseValue;
  }
}

/** A jump of the own character longer than this is another place, not walking (m). */
export const RELOCATE_M = 48;

/** Where the own character was drawn last, kept over a reconnection. */
export class SelfPlace {
  private last: { x: number; z: number } | null = null;

  get known(): Readonly<{ x: number; z: number }> | null {
    return this.last;
  }

  /** Records the drawn position; true when the character jumped to another place. */
  moveTo(x: number, z: number): boolean {
    if (!this.last) {
      this.last = { x, z };
      return false;
    }
    const jumped = Math.hypot(x - this.last.x, z - this.last.z) > RELOCATE_M;
    this.last.x = x;
    this.last.z = z;
    return jumped;
  }

  forget(): void {
    this.last = null;
  }
}
