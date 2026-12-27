/** Lamps anybody may light (P3, `zone.lamps`): which ones burn now. For the layer, the plate and the key. */
import { serviceToken } from '@ronnage/shared';
import type { LampsMessage } from '@ronnage/protocol';

export interface LampsNow {
  /** Whether a lamp burns at a time (`performance.now()`). */
  burns(id: string, point: number, nowMs: number): boolean;
}
export const LAMPS = serviceToken<LampsNow>('lamps');

/** What the last message said, counted down from the moment it came. */
export class LampStore implements LampsNow {
  private readonly until = new Map<string, number>();

  set({ groups }: LampsMessage, nowMs: number): void {
    this.until.clear();
    for (const { id, lit } of groups)
      for (const { point, leftMs } of lit) this.until.set(`${id}:${point}`, nowMs + leftMs);
  }

  burns(id: string, point: number, nowMs: number): boolean {
    return this.leftMs(id, point, nowMs) > 0;
  }

  /** How long it still burns (ms), 0 = it is dark. */
  leftMs(id: string, point: number, nowMs: number): number {
    return Math.max(0, (this.until.get(`${id}:${point}`) ?? 0) - nowMs);
  }

  clear(): void {
    this.until.clear();
  }
}
