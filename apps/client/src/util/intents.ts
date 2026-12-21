/** Small pure helpers of the in-world flow (kept out of app.ts so they are unit-testable). */

/** Other players in view: the visible set without the own character. */
export function nearbyCount(visible: ReadonlySet<number>, selfId: number | null): number {
  if (selfId === null) return Math.max(0, visible.size - 1);
  return visible.size - (visible.has(selfId) ? 1 : 0);
}

/** Next movement intent number (wraps at 2^32 like the protocol's `seq`). */
export function nextMoveSeq(seq: number): number {
  return (seq + 1) >>> 0;
}
