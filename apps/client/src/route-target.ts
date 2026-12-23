/**
 * M4.15 (ADR 0048, docs/milestones/M4.15.md §7.2): where the own character is walking to. One small
 * state the ground marker, the minimap, the atlas and the compass agree on. Pure (no DOM, no time):
 *
 * - a `move_to` is remembered by `intend`; its `path` sets the destination: `route` (a long walk)
 *   or the last point. Until then the previous walk goes on and keeps its destination;
 * - `retimed` and `extended` paths of the same walk keep it (`extended` brings it back when it was
 *   lost), `route_ended` moves it to the end of the running leg;
 * - it is gone on arrival (the server stands after it has walked, or stands at the destination) and
 *   by `cancel`: stop, movement keys, cast, death, a new room;
 * - an attack, a pickup or a waystone journey (`other`) may be refused or need no step at all, and
 *   then the server walks on: they end the walk only when the server does (it stands, or it sends
 *   a path with another `seq`).
 *
 * Paths the player did not ask for with a click on the ground or a map (approach to a mob or a
 * drop) never become a destination: their `seq` was not announced by `intend`.
 */
import type { PathMessage, RouteEndedMessage } from '@ronnage/protocol';

export interface RoutePoint {
  x: number;
  z: number;
}

/** The server position counts as "at the destination" within this distance (m). */
export const ROUTE_ARRIVE_M = 0.6;

function lastPoint(points: readonly number[]): RoutePoint | null {
  const x = points.at(-2);
  const z = points.at(-1);
  return x === undefined || z === undefined ? null : { x, z };
}

export class RouteTarget {
  /** `seq` of every `move_to` without an answer, oldest first. */
  private asked: number[] = [];
  /** Another movement intent was sent after the newest `move_to` (`other`). */
  private overtaken = false;
  /** `seq` of the walk under way (kept after an arrival until the next intent). */
  private walk: number | null = null;
  private point: RoutePoint | null = null;
  /** End of the leg the server walks now. */
  private legEnd: RoutePoint | null = null;
  /** The server reported `moving` on this walk. */
  private walked = false;

  /** Where the character goes, null when it goes nowhere. */
  get destination(): RoutePoint | null {
    return this.point;
  }

  /** A `move_to` with `seq` was sent. */
  intend(seq: number): void {
    this.asked.push(seq);
    this.overtaken = false;
  }

  /**
   * An attack, a pickup or a waystone journey was sent. The walk goes on until the server ends it;
   * from now on a standing character ends it even when it has not taken a step yet.
   */
  other(): void {
    this.overtaken = true;
    if (this.point) this.walked = true;
  }

  /** A `path` arrived; returns the destination (null = this path is none of ours). */
  path(
    message: Pick<PathMessage, 'seq' | 'points' | 'route' | 'retimed' | 'extended'>,
  ): RoutePoint | null {
    const end = lastPoint(message.points);
    if (!end) return null;
    const goal = message.route ? { x: message.route.x, z: message.route.z } : end;
    const answered = this.asked.indexOf(message.seq);
    if (answered >= 0) {
      this.asked.splice(0, answered + 1);
      this.walk = message.seq;
      this.walked = this.overtaken && this.asked.length === 0;
    } else if (!(message.retimed || message.extended)) {
      // The approach to a mob or a drop: it took the place of the walk.
      this.endWalk();
      return null;
    } else if (message.seq !== this.walk) {
      return null;
    } else if (!this.point) {
      // The walk goes on although it looked finished: the next standing sample ends it.
      this.walked = true;
    }
    this.legEnd = end;
    this.point = goal;
    return goal;
  }

  /** `move_rejected`: the walk before that click goes on. */
  rejected(seq: number): void {
    this.asked = this.asked.filter((asked) => asked !== seq);
  }

  /** `route_ended`: the new destination (the end of the running leg), null = not this walk. */
  ended(message: Pick<RouteEndedMessage, 'seq'>): RoutePoint | null {
    if (message.seq !== this.walk || !this.point) return null;
    this.point = this.legEnd;
    return this.point;
  }

  /** The newest server position of the own character. */
  self(sample: { x: number; z: number; moving: boolean }): void {
    if (!this.point) return;
    if (sample.moving) {
      this.walked = true;
      return;
    }
    const near = Math.hypot(sample.x - this.point.x, sample.z - this.point.z) <= ROUTE_ARRIVE_M;
    if (this.walked || near) this.point = null;
  }

  /** The walk was given up (stop, keys, cast, death, a new room). */
  cancel(): void {
    this.asked = [];
    this.overtaken = false;
    this.endWalk();
  }

  private endWalk(): void {
    this.walk = null;
    this.point = null;
    this.legEnd = null;
    this.walked = false;
  }
}
