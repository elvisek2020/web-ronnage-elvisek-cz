/**
 * M6.1 (docs/milestones/M6.1.md §9.6): a click or the pickup key on a quest object: at hand it is
 * used at once, farther away the character first walks to the point (it is walkable) and uses it on
 * arrival. The server knows nothing of the walk, so any other own intent forgets it. Pure: positions
 * and time are passed in.
 */

/** Client gap between two `quest_use` (server limit 2/s). */
export const USE_INTERVAL_MS = 600;
/** The drawn figure may be this much ahead of the server when a walk arrives (m). */
export const ARRIVAL_MARGIN_M = 0.6;

export interface UsePoint {
  readonly objectId: string;
  readonly index: number;
  readonly x: number;
  readonly z: number;
}
interface Ground {
  readonly x: number;
  readonly z: number;
}

const metres = (a: Ground, b: Ground) => Math.hypot(a.x - b.x, a.z - b.z);

export class QuestUseIntent {
  private walkingTo: UsePoint | null = null;
  private lastSentMs = Number.NEGATIVE_INFINITY;

  constructor(private readonly radiusM: number) {}

  /** The point the character walks to in order to use it. */
  get target(): UsePoint | null {
    return this.walkingTo;
  }

  /** What a click or the key on `point` means from `self`; nothing is remembered yet. */
  plan(point: UsePoint, self: Ground, nowMs: number): 'use' | 'walk' | 'wait' {
    if (metres(point, self) > this.radiusM) return 'walk';
    return nowMs - this.lastSentMs < USE_INTERVAL_MS ? 'wait' : 'use';
  }

  /** `quest_use` went out. */
  sent(nowMs: number): void {
    this.lastSentMs = nowMs;
    this.walkingTo = null;
  }

  /** The `move_to` to the point went out: use it on arrival. */
  walk(point: UsePoint): void {
    this.walkingTo = point;
  }

  cancel(): void {
    this.walkingTo = null;
  }

  /** Every frame: the point to use now because the character arrived, else null. */
  arrived(self: Ground, nowMs: number): UsePoint | null {
    const point = this.walkingTo;
    if (!point || nowMs - this.lastSentMs < USE_INTERVAL_MS) return null;
    return metres(point, self) <= Math.max(0, this.radiusM - ARRIVAL_MARGIN_M) ? point : null;
  }
}
