/**
 * M4.16 (docs/milestones/M4.16.md §7): the numbers of „Monitor výkonu“. `FrameRecorder.frame` runs in
 * every drawn frame, so it only writes into fixed arrays; everything else happens once a second.
 */
import { FRAME_WINDOW, type FrameStats } from './contracts';

/** A longer gap (ms) is a hidden tab, not a slow frame: the window starts again. */
export const MAX_FRAME_GAP_MS = 1000;
/** Rate and times are of about the last second. */
const RECENT_MS = 1000;
/** Less than this (ms) says nothing yet. */
const MIN_SPAN_MS = 500;

export class FrameRecorder {
  private readonly gaps = new Float32Array(FRAME_WINDOW);
  private readonly scripts = new Float32Array(FRAME_WINDOW);
  private readonly sorted = new Float32Array(FRAME_WINDOW);
  private next = 0;
  private count = 0;
  private last = -1;

  /** A frame at `nowMs` (time of the animation frame) whose callback of ours took `scriptMs`. */
  frame(nowMs: number, scriptMs: number): void {
    const gap = nowMs - this.last;
    const first = this.last < 0;
    this.last = nowMs;
    if (first) return;
    if (!(gap > 0 && gap <= MAX_FRAME_GAP_MS)) {
      // The same time twice is one frame of the browser; a long gap starts again.
      if (gap !== 0) this.count = 0;
      return;
    }
    this.gaps[this.next] = gap;
    this.scripts[this.next] = scriptMs;
    this.next = (this.next + 1) % FRAME_WINDOW;
    if (this.count < FRAME_WINDOW) this.count += 1;
  }

  read(): FrameStats | null {
    const { count, sorted } = this;
    let span = 0;
    let script = 0;
    let frames = 0;
    while (frames < count && span < RECENT_MS) {
      const at = (this.next - 1 - frames + FRAME_WINDOW) % FRAME_WINDOW;
      span += this.gaps[at] ?? 0;
      script += this.scripts[at] ?? 0;
      frames += 1;
    }
    if (span < MIN_SPAN_MS) return null;
    for (let i = 0; i < count; i += 1) {
      sorted[i] = this.gaps[(this.next - 1 - i + FRAME_WINDOW) % FRAME_WINDOW] ?? 0;
    }
    // The unused tail is 0 and stays in front.
    sorted.fill(0, count).sort();
    const slowest = Math.max(1, Math.round(count / 100));
    let worst = 0;
    for (let i = 1; i <= slowest; i += 1) worst += sorted[FRAME_WINDOW - i] ?? 0;
    return {
      fps: (frames * 1000) / span,
      worstFps: (slowest * 1000) / worst,
      frameMs: span / frames,
      scriptShare: Math.min(1, script / span),
    };
  }

  reset(): void {
    this.next = 0;
    this.count = 0;
    this.last = -1;
  }
}

/** Responses the median (a single slow one does not jump) and the jitter are made of. */
const PING_MEDIAN = 5;
const PING_JITTER = 10;

export class PingRecorder {
  private samples: number[] = [];

  /** A round trip (ms); anything impossible is ignored. */
  add(ms: number): void {
    if (!Number.isFinite(ms) || ms < 0) return;
    this.samples.push(ms);
    if (this.samples.length > PING_JITTER) this.samples.shift();
  }

  /** Median of the last ones and the mean difference of neighbours, null before the first. */
  read(): { ms: number; jitterMs: number } | null {
    const { samples } = this;
    if (samples.length === 0) return null;
    const recent = samples.slice(-PING_MEDIAN).sort((a, b) => a - b);
    const mid = recent.length >> 1;
    const upper = recent[mid] ?? 0;
    const ms = recent.length % 2 === 1 ? upper : ((recent[mid - 1] ?? 0) + upper) / 2;
    let jump = 0;
    for (let i = 1; i < samples.length; i += 1) {
      jump += Math.abs((samples[i] ?? 0) - (samples[i - 1] ?? 0));
    }
    return { ms, jitterMs: samples.length < 2 ? 0 : jump / (samples.length - 1) };
  }

  reset(): void {
    this.samples = [];
  }
}
