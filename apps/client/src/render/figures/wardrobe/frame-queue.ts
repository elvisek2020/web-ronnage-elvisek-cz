/**
 * M6.5: spreads heavy work over frames: one job a frame while the player looks at the world, everything at once
 * while a loading screen covers it (the rule of `render/npcs.ts`). A crowd that comes into view gets dressed
 * within a second instead of stopping the picture.
 */
import { worldCovered } from '../../world-cover';

/** Calls back on the next frame. */
export type NextFrame = (callback: () => void) => void;

const nextFrame: NextFrame = (callback) => {
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(callback);
  else setTimeout(callback, 0);
};

export class FrameQueue {
  /** A job says whether it did something: one nobody wants any more does not cost a turn. */
  private readonly jobs: (() => boolean)[] = [];
  private waiting = false;

  constructor(
    private readonly frame: NextFrame = nextFrame,
    private readonly covered: () => boolean = worldCovered,
  ) {}

  /** Jobs that still wait. */
  get length(): number {
    return this.jobs.length;
  }

  /**
   * The result of `job`, run in its turn; rejects with what it throws. A job that is not `wanted` any more when
   * its turn comes is left out (null).
   */
  run<T>(job: () => T): Promise<T>;
  run<T>(job: () => T, wanted: () => boolean): Promise<T | null>;
  run<T>(job: () => T, wanted = (): boolean => true): Promise<T | null> {
    return new Promise((resolve, reject) => {
      this.jobs.push(() => {
        if (!wanted()) {
          resolve(null);
          return false;
        }
        try {
          resolve(job());
        } catch (error) {
          reject(error instanceof Error ? error : new Error(String(error)));
        }
        return true;
      });
      if (this.covered()) this.drain(Number.POSITIVE_INFINITY);
      else this.wait();
    });
  }

  private drain(limit: number): void {
    for (let done = 0; done < limit;) {
      const job = this.jobs.shift();
      if (!job) return;
      if (job()) done += 1;
    }
  }

  private wait(): void {
    if (this.waiting || this.jobs.length === 0) return;
    this.waiting = true;
    this.frame(() => {
      this.waiting = false;
      this.drain(this.covered() ? Number.POSITIVE_INFINITY : 1);
      this.wait();
    });
  }
}
