/**
 * Fingers that go apart or together on the world (docs/modules/client-touch.md „Přiblížení“): the distance of the camera follows
 * them, while their middle goes on turning it. Pure; lives as long as the same fingers are down (`TouchGestures`).
 *
 * A browser tells of the fingers of one frame one after the other, so between two events a pair that only turns the camera
 * seems to go apart and together by a whole step. What counts is therefore what every one of the last events agrees on, one for each finger:
 * a value inside of their range has not changed.
 */
export interface CameraMove {
  dx: number;
  dy: number;
  /** The distance of the camera times this; absent = the fingers only turn. */
  zoom?: number;
}

export interface Point {
  x: number;
  y: number;
}

/** Turning the camera is no pinch: the fingers have to come this much nearer or further (px) … */
export const PINCH_START_PX = 24;
/** … before their middle has gone this far (px); from there on it is measured anew. */
export const PINCH_TURN_PX = 48;
/** Closer fingers count as this far apart (px): a tremble would be a leap. */
const LEAST_SPREAD_PX = 40;

interface Hand {
  /** Middle of the fingers. */
  readonly x: number;
  readonly y: number;
  /** How far apart they are; three count as wide as two. */
  readonly spread: number;
}

function handOf(fingers: readonly Readonly<Point>[]): Hand {
  const mean = (of: (finger: Readonly<Point>) => number) =>
    fingers.reduce((sum, finger) => sum + of(finger), 0) / fingers.length;
  const x = mean((finger) => finger.x);
  const y = mean((finger) => finger.y);
  return { x, y, spread: 2 * mean((finger) => Math.hypot(finger.x - x, finger.y - y)) };
}

export class Pinch {
  /** The latest events, one for each finger. */
  private readonly last: Hand[];
  /** Turning: where the measuring began. Pinching: what the camera has followed. */
  private at: Hand;
  private pinching = false;

  constructor(fingers: readonly Readonly<Point>[]) {
    this.at = handOf(fingers);
    this.last = [this.at];
  }

  /** After one of the fingers has moved. Null = no pinch, the camera only turns. */
  move(fingers: readonly Readonly<Point>[]): CameraMove | null {
    const now = handOf(fingers);
    this.last.push(now);
    if (this.last.length > fingers.length) this.last.shift();
    const { at } = this;
    const spread = this.agreed('spread');
    if (this.pinching) {
      this.at = { x: this.agreed('x'), y: this.agreed('y'), spread };
      return {
        dx: this.at.x - at.x,
        dy: this.at.y - at.y,
        zoom: Math.max(LEAST_SPREAD_PX, at.spread) / Math.max(LEAST_SPREAD_PX, spread),
      };
    }
    const way = Math.hypot(now.x - at.x, now.y - at.y);
    this.pinching =
      Math.abs(spread - at.spread) >= PINCH_START_PX * Math.max(1, way / PINCH_TURN_PX);
    // From here on, without a leap over what it took to begin.
    if (this.pinching || way >= PINCH_TURN_PX) this.at = { ...now, spread };
    return null;
  }

  /** The value of `at`, moved only as far as all of the latest events have it. */
  private agreed(what: keyof Hand): number {
    const values = this.last.map((hand) => hand[what]);
    return Math.min(Math.max(this.at[what], Math.min(...values)), Math.max(...values));
  }
}
