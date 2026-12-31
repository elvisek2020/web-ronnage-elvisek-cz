/**
 * Whether this computer is too slow for its quality (docs/modules/client-shell.md „Když počítač nestíhá“). Pure: the renderer tells it every
 * frame of the game, never those that say nothing about the computer (loading, calm, under a window). It only believes what lasts, and only
 * at the smallest size of the picture (`dynamic-resolution.ts`), where nothing but a lower quality is left. Fingers have a rule of their own
 * (`DynamicResolution.strained`).
 */

/** Under so many pictures a second the game is slow, under so many clearly. */
export const SLOW_FPS = 42;
export const CLEARLY_SLOW_FPS = 33;
/** So many slow seconds are believed; a clearly slow one counts for more, a good one takes back twice its time. */
export const BELIEVED_S = 20;
const CLEAR_WEIGHT = 2.5;
const GOOD_WEIGHT = 2;
/** A long slow time is forgotten as soon as a short one. */
const MOST_S = BELIEVED_S + 5;

const WINDOW_S = 1;
/** A window with a longer frame is a stall (a tile, a shader) … */
const STALL_S = 0.2;
/** … unless none of its frames was shorter than this: then the whole game crawls, and no stall counts for more than so long (s). */
const CRAWL_S = 0.1;
const CRAWL_MOST_S = 1.5;

/**
 * Held from outside: a screen of 24 to 30 pictures a second, a browser or a driver that saves power. The steps are all the same then (within
 * so many seconds): a picture may be lost now and then, but none ever comes sooner. On a computer that cannot keep up one does every second or
 * two, also where it makes nearly 30. And the page does not work for longer than a picture of a fast screen lasts.
 */
const HELD_FROM_FPS = 21;
const HELD_STEP_S = 0.002;
const HELD_SHARE = 0.85;
const HELD_WORK_S = 1 / 60;

/** How much of a new second goes into the rate. */
const RATE_SHARE = 0.25;

export class SlowPicture {
  private steps: number[] = [];
  private elapsed = 0;
  private work = 0;
  private smallest = true;
  private slowS = 0;
  private fps = 0;

  /** Pictures a second of the smallest picture, once they have been too few for a while; null = they are enough, or nobody knows yet. */
  get rate(): number | null {
    return this.slowS >= BELIEVED_S ? this.fps : null;
  }

  /** Another quality or another place: from the beginning. */
  reset(): void {
    this.hold();
    this.slowS = 0;
    this.fps = 0;
  }

  /** The next frames say nothing; what was found before them stays. */
  hold(): void {
    this.steps = [];
    this.elapsed = 0;
    this.work = 0;
    this.smallest = true;
  }

  /**
   * One frame of `dtS` seconds, `workS` of them the page itself was busy. `smallest` = the picture cannot get any smaller; `pace` = share of 60
   * pictures a second that is drawn at most („Šetřit baterii“).
   */
  push(dtS: number, workS: number, smallest: boolean, pace = 1): void {
    if (!(dtS > 0)) return;
    this.steps.push(dtS);
    this.elapsed += dtS;
    this.work += workS;
    this.smallest &&= smallest;
    if (this.elapsed < WINDOW_S) return;
    this.judge(pace);
    this.hold();
  }

  private judge(pace: number): void {
    const { elapsed: seconds, steps } = this;
    const fps = steps.length / seconds;
    if (Math.min(...steps) >= CRAWL_S) {
      this.slow(fps, Math.min(seconds, CRAWL_MOST_S) * CLEAR_WEIGHT);
      return;
    }
    if (Math.max(...steps) > STALL_S) return;
    if (fps >= SLOW_FPS * pace) this.fine(seconds * GOOD_WEIGHT);
    else if (this.held(fps)) this.fine(seconds);
    else if (this.smallest)
      this.slow(fps, seconds * (fps < CLEARLY_SLOW_FPS * pace ? CLEAR_WEIGHT : 1));
  }

  private fine(seconds: number): void {
    this.slowS = Math.max(0, this.slowS - seconds);
  }

  private slow(fps: number, seconds: number): void {
    this.fps = this.slowS > 0 ? this.fps + (fps - this.fps) * RATE_SHARE : fps;
    this.slowS = Math.min(MOST_S, this.slowS + seconds);
  }

  private held(fps: number): boolean {
    const { steps, work } = this;
    if (fps < HELD_FROM_FPS || work / steps.length > HELD_WORK_S) return false;
    const middle = [...steps].sort((a, b) => a - b)[steps.length >> 1] ?? 0;
    if (Math.min(...steps) < middle - HELD_STEP_S) return false;
    return steps.filter((step) => step <= middle + HELD_STEP_S).length >= steps.length * HELD_SHARE;
  }
}
