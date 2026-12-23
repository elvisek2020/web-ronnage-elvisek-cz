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

/**
 * M4.16: a `skill_use` takes a number too (its walk into range needs one), but in reach it moves nobody:
 * until the server says it walks, the intent before it still decides which `path` counts.
 */
export class DecidingSeq {
  private quiet: { from: number; to: number } | null = null;

  /** A skill took the number after `latest`; returns it. */
  skill(latest: number): number {
    const to = nextMoveSeq(latest);
    this.quiet = { from: this.quiet?.to === latest ? this.quiet.from : latest, to };
    return to;
  }

  /** The skill `seq` walks: from now on its own paths count. */
  walks(seq: number): void {
    if (this.quiet?.to === seq) this.quiet = null;
  }

  /** Does an answer with `seq` belong to the intent that moves the character? */
  decides(seq: number, latest: number): boolean {
    return seq === (this.quiet?.to === latest ? this.quiet.from : latest);
  }
}

/** `seq` was given out before `other` (the shorter way round the uint32 circle). */
export function isOlderSeq(seq: number, other: number): boolean {
  return seq !== other && (other - seq) >>> 0 < 2 ** 31;
}
