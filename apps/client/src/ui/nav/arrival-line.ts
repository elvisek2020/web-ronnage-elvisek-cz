/**
 * M6.3 (docs/modules/client-travel.md): an arrival said once. A trip or a respawn ends in a place that has a
 * banner of its own, so the sentence about the arrival waits a moment for it: the banner takes it as its
 * second line (or makes it needless), otherwise it is shown as a notice. Behind the veil of a jump the
 * waiting starts when the veil goes. Timers are injected in tests through vitest's fake ones.
 */
export class ArrivalLine {
  private pending: { subtitle: string | null; otherwise: () => void } | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private held = false;

  constructor(private readonly waitMs: number) {}

  wait(subtitle: string | null, otherwise: () => void): void {
    this.cancel();
    this.pending = { subtitle, otherwise };
    if (!this.held) this.start();
  }

  /** A banner is shown now: its second line from the arrival, null = its own. */
  takenByBanner(): string | null {
    const line = this.pending?.subtitle ?? null;
    this.cancel();
    return line;
  }

  /** While a veil covers the world nothing is decided. */
  setHeld(held: boolean): void {
    this.held = held;
    if (held) this.stop();
    else if (this.pending) this.start();
  }

  cancel(): void {
    this.stop();
    this.pending = null;
  }

  private start(): void {
    this.stop();
    this.timer = setTimeout(() => {
      this.timer = null;
      const { pending } = this;
      this.pending = null;
      pending?.otherwise();
    }, this.waitMs);
  }

  private stop(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }
}
