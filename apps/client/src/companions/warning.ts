/**
 * D2 (docs/modules/client-companions.md): „Uhni!“ of the companion. Only from what the client knows anyway: an announced attack has lain under the own feet for so
 * long and the character has not moved since. Once per mark. Pure.
 */
interface Place {
  readonly x: number;
  readonly z: number;
}

/** Whoever has gone this far is on the way out (m). */
const MOVED_M = 0.4;

export class CompanionWarning {
  private under: { readonly mark: number; readonly at: Place; readonly sinceMs: number } | null =
    null;
  private readonly said = new Set<number>();

  constructor(private readonly afterMs: number) {}

  /** Every frame. `mark` = id of the attack that will hit here, null = none; `quiet` = somebody says it already, or he is not near: it counts as said. */
  step(mark: number | null, at: Place | null, quiet: boolean, nowMs: number): boolean {
    if (mark === null || !at) {
      this.under = null;
      // Ids of the server never come again; nobody stands in many at once.
      if (this.said.size > 32) this.said.clear();
      return false;
    }
    const { under } = this;
    if (under?.mark !== mark || Math.hypot(at.x - under.at.x, at.z - under.at.z) > MOVED_M) {
      this.under = { mark, at: { x: at.x, z: at.z }, sinceMs: nowMs };
      return false;
    }
    if (this.said.has(mark) || nowMs - under.sinceMs < this.afterMs) return false;
    this.said.add(mark);
    return !quiet;
  }
}
