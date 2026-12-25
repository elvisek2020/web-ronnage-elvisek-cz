/**
 * R2.1: `ping` of the SDK room keeps one start and one answer. A second question before the answer of the first would take it
 * away and measure from its own, later start: far too short. So whoever asks meanwhile gets the same answer.
 */
type Answer = (ms: number) => void;

/** An answer this late (ms) went down with its socket. */
const LOST_MS = 5000;

export class SharedPing {
  private waiting: Answer[] = [];
  private askedAtMs = Number.NEGATIVE_INFINITY;

  constructor(private readonly ping: (answer: Answer) => void) {}

  ask(answer: Answer, nowMs: number): void {
    if (this.waiting.length > 0 && nowMs - this.askedAtMs < LOST_MS) {
      this.waiting.push(answer);
      return;
    }
    const waiting = [answer];
    this.waiting = waiting;
    this.askedAtMs = nowMs;
    this.ping((ms) => {
      if (this.waiting === waiting) this.waiting = [];
      for (const one of waiting.splice(0)) one(ms);
    });
  }
}
