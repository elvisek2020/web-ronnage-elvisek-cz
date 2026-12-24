/**
 * M4.19: what the bots of one process tell each other: who hunts which creature and who goes where, so that
 * they never share prey and never make a crowd. Pure (time comes in).
 */
import type { Point } from '@ronnage/loadtest/kit';
import { distance } from './world';

/** A claim on a creature holds this long: a fight is over by then. */
const CLAIM_MS = 120_000;

export class Commons {
  private readonly claims = new Map<number, { slot: number; untilMs: number }>();
  private readonly spots = new Map<number, Point>();

  /** The creature belongs to the bot until the fight ends; false = another bot was first. */
  claim(slot: number, creature: number, nowMs: number): boolean {
    if (this.isTaken(slot, creature, nowMs)) return false;
    this.release(slot);
    this.claims.set(creature, { slot, untilMs: nowMs + CLAIM_MS });
    return true;
  }

  isTaken(slot: number, creature: number, nowMs: number): boolean {
    const claim = this.claims.get(creature);
    return claim !== undefined && claim.slot !== slot && nowMs < claim.untilMs;
  }

  release(slot: number): void {
    for (const [creature, claim] of this.claims) {
      if (claim.slot === slot) this.claims.delete(creature);
    }
  }

  /** Where the bot stands or is going to. */
  settle(slot: number, at: Point): void {
    this.spots.set(slot, { x: at.x, z: at.z });
  }

  /** Other bots that are or will be within `radiusM`. */
  around(slot: number, at: Point, radiusM: number): number {
    let count = 0;
    for (const [other, spot] of this.spots) {
      if (other !== slot && distance(spot, at) <= radiusM) count++;
    }
    return count;
  }

  leave(slot: number): void {
    this.release(slot);
    this.spots.delete(slot);
  }
}
