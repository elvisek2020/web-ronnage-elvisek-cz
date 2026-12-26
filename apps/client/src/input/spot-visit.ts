/**
 * R2.4 (docs/modules/client-portals.md): a click or the pickup key on a thing that wants the character beside it, an arch or a fire
 * bowl: within reach it is used at once, from farther the character walks up first and uses it on arrival, like an object of a quest
 * (`quest-use-intent.ts`). The server knows nothing of the walk, so any other own intent forgets it. Pure: positions and time are passed in.
 */
import type { CollisionGrid } from '@ronnage/shared';
import { mapWalkPoint } from '../npc/map-walk';
import { ARRIVAL_MARGIN_M } from './quest-use-intent';

export interface Spot {
  readonly id: string;
  readonly x: number;
  readonly z: number;
  /** The server lets one use it from here (m). */
  readonly useRadiusM: number;
}
interface Ground {
  readonly x: number;
  readonly z: number;
}

/** Client gap between two uses (ms): the server takes one a second. */
export const SPOT_INTERVAL_MS = 1100;

export interface SpotVisitDeps<S extends Spot> {
  self(): Ground | null;
  grid(): CollisionGrid | null;
  /** Ordinary `move_to`; false = refused locally (seated: „Nejdřív vstaň“ was shown). */
  moveTo(x: number, z: number): boolean;
  /** Asks the server; false = nothing went out. */
  use(spot: S): boolean;
}

export const metresTo = (spot: Ground, from: Ground): number =>
  Math.hypot(spot.x - from.x, spot.z - from.z);

/** The nearest of the spots within `reachM(spot)`, null = none. */
export function nearestSpot<S extends Spot>(
  spots: readonly S[],
  from: Ground,
  reachM: (spot: S) => number,
): S | null {
  let best: S | null = null;
  for (const spot of spots) {
    const metres = metresTo(spot, from);
    if (metres <= reachM(spot) && (!best || metres < metresTo(best, from))) best = spot;
  }
  return best;
}

export class SpotVisit<S extends Spot> {
  private target: S | null = null;
  private lastMs = Number.NEGATIVE_INFINITY;
  /** `moveTo` is an own intent like any other: it must not cancel the walk it starts. */
  private starting = false;

  constructor(private readonly deps: SpotVisitDeps<S>) {}

  /** What the character walks to in order to use it. */
  get walkingTo(): S | null {
    return this.target;
  }

  /** Click or key. */
  interact(spot: S, nowMs: number): void {
    const self = this.deps.self();
    if (!self) return;
    if (metresTo(spot, self) <= spot.useRadiusM) {
      this.use(spot, nowMs);
      return;
    }
    const { x, z } = mapWalkPoint(spot, [], this.deps.grid(), self);
    this.starting = true;
    const sent = this.deps.moveTo(x, z);
    this.starting = false;
    if (sent) this.target = spot;
  }

  /** Every frame: the walk arrived. */
  update(nowMs: number): void {
    const { target } = this;
    const self = target && this.deps.self();
    if (!target || !self) return;
    // The drawn figure may be a little ahead of the server.
    if (metresTo(target, self) <= Math.max(0, target.useRadiusM - ARRIVAL_MARGIN_M))
      this.use(target, nowMs);
  }

  /** Any other own intent, `self`, death. */
  cancel(): void {
    if (!this.starting) this.target = null;
  }

  private use(spot: S, nowMs: number): void {
    if (nowMs - this.lastMs < SPOT_INTERVAL_MS) return;
    this.target = null;
    if (this.deps.use(spot)) this.lastMs = nowMs;
  }
}
