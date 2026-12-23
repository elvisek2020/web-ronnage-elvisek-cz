/**
 * M6.2 photo mode readiness (docs/milestones/M6.2.md §11.10, §17): when may the capture script
 * take the shot? Pure (tested): the scene is set, no asset load is pending, the world scene has no
 * job left (M6.3: `WorldScene.pendingWork()`: terrain, vegetation, town), the draw statistics
 * have not changed for `stableFrames` frames (terrain tiles, props and ground cover around the
 * camera are built; W3 builds them lazily, at most one tile per frame) and at least `minFrames`
 * frames were drawn since the scene appeared. A hard timeout still marks the view ready, so a
 * broken asset never blocks the polish loop (the stats then show what was drawn).
 */

export interface ReadinessOptions {
  /** Frames to draw after the scene is set, at least (default 30). */
  readonly minFrames: number;
  /** Consecutive frames with identical calls/triangles and no pending loads (default 30). */
  readonly stableFrames: number;
  /** Seconds after the start when the view counts as ready regardless (default 75). */
  readonly timeoutS: number;
}

export const DEFAULT_READINESS: ReadinessOptions = {
  minFrames: 30,
  stableFrames: 30,
  timeoutS: 75,
};

export interface ReadinessFrame {
  /** The zone scene is in the world scene (or the zone has none). */
  sceneReady: boolean;
  /** Asset loads still in flight. */
  pendingLoads: number;
  /** M6.3: terrain, vegetation and town jobs still to do (`WorldScene.pendingWork()`). */
  pendingWork: number;
  calls: number;
  triangles: number;
  dtS: number;
}

export class PhotoReadinessTracker {
  private framesSinceScene = 0;
  private stable = 0;
  private lastCalls = -1;
  private lastTriangles = -1;
  private elapsedS = 0;
  private done = false;
  timedOut = false;

  constructor(private readonly options: ReadinessOptions = DEFAULT_READINESS) {}

  get ready(): boolean {
    return this.done;
  }

  /** Feed one drawn frame; returns true from the frame the view is ready on (and stays true). */
  frame(input: ReadinessFrame): boolean {
    if (this.done) return true;
    this.elapsedS += Math.max(input.dtS, 0);
    if (this.elapsedS >= this.options.timeoutS) {
      this.done = true;
      this.timedOut = true;
      return true;
    }
    if (!input.sceneReady) return false;
    this.framesSinceScene++;
    const same = input.calls === this.lastCalls && input.triangles === this.lastTriangles;
    this.lastCalls = input.calls;
    this.lastTriangles = input.triangles;
    const idle = input.pendingLoads === 0 && input.pendingWork === 0;
    this.stable = same && idle ? this.stable + 1 : 0;
    if (
      this.framesSinceScene >= this.options.minFrames &&
      this.stable >= this.options.stableFrames
    ) {
      this.done = true;
    }
    return this.done;
  }
}

/** Frames per second over a sliding window of frame times. */
export class FpsWindow {
  private readonly samples: number[] = [];
  constructor(private readonly size = 60) {}

  push(dtS: number): void {
    if (!(dtS > 0)) return;
    this.samples.push(dtS);
    if (this.samples.length > this.size) this.samples.shift();
  }

  get fps(): number {
    const total = this.samples.reduce((sum, dt) => sum + dt, 0);
    return total > 0 ? Math.round((this.samples.length / total) * 10) / 10 : 0;
  }
}
