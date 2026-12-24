/**
 * M6.1 (docs/milestones/M6.1.md §9.6): the own figure looks at the quest object it works on. The server
 * does not turn the character there, so only the drawing does: until it walks away or the server turns
 * it to something else (a cast, a blow, a talk). Work that begins during the last steps waits for the
 * character to stand (a totem opens its window on arrival). Pure.
 */
import type { Pose } from './interpolation';

/** How fast the figure turns to the object (1/s). */
const LOOK_RATE = 9;
/** After the work the figure looks on until its own heading turned this far (rad). */
const TURNED_AWAY = 0.1;

interface Ground {
  readonly x: number;
  readonly z: number;
}
/** Shortest turn from one heading to another (rad), -π … π. */
const turnTo = (from: number, to: number): number =>
  Math.atan2(Math.sin(to - from), Math.cos(to - from));

export class SelfGaze {
  private at: Ground | null = null;
  private working = false;
  /** The character was still moving when the work began. */
  private arriving = false;
  /** Heading of the pose during the work. */
  private own = 0;
  /** Heading drawn on the way to the object. */
  private drawn = 0;

  /** The work at `at` begins; null = it ended, the look stays. */
  work(at: Ground | null): void {
    this.working = at !== null;
    if (at) this.at = at;
    // Over before the character stood: nothing to look at.
    else if (this.arriving) this.at = null;
    this.arriving = at !== null;
  }

  clear(): void {
    this.at = null;
    this.working = false;
    this.arriving = false;
  }

  apply(pose: Pose, dtS: number): Pose {
    if (this.working) this.own = pose.heading;
    if (this.arriving && pose.moving) {
      this.drawn = pose.heading;
      return pose;
    }
    this.arriving = false;
    const { at } = this;
    if (!at || pose.moving || Math.abs(turnTo(this.own, pose.heading)) > TURNED_AWAY) {
      this.at = null;
      this.drawn = pose.heading;
      return pose;
    }
    const wanted = Math.atan2(at.x - pose.x, at.z - pose.z);
    this.drawn += turnTo(this.drawn, wanted) * (1 - Math.exp(-dtS * LOOK_RATE));
    return { ...pose, heading: this.drawn };
  }
}
