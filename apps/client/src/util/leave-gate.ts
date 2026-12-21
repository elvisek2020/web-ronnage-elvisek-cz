/**
 * M4.2 §7.2 (finding 7): the character list right after "Opustit svět" must be requested only
 * after the server processed the consented leave. The leave (WebSocket frame) and
 * `GET /api/characters` (separate HTTP connection) travel on independent connections, so their
 * order on the server is not guaranteed unless the client waits for `room.leave()` to settle (the
 * SDK resolves it when the server closed the socket, i.e. after the room's onLeave armed the save
 * barrier). A hung socket must not block navigation: the wait is capped.
 */
export class LeaveGate {
  private pending: Promise<void> | null = null;

  constructor(
    private readonly timeoutMs: number,
    private readonly setTimer: (run: () => void, ms: number) => unknown = (run, ms) =>
      setTimeout(run, ms),
  ) {}

  /** Records a leave in progress (`Connection.stop()`); a rejection counts as settled. */
  track(leave: Promise<unknown>): void {
    const settled = leave.then(
      () => undefined,
      () => undefined,
    );
    const capped = new Promise<void>((resolve) => {
      this.setTimer(resolve, this.timeoutMs);
      void settled.then(resolve);
    });
    const tracked: Promise<void> = capped.then(() => {
      if (this.pending === tracked) this.pending = null;
    });
    this.pending = tracked;
  }

  /** True while a tracked leave has neither settled nor timed out. */
  get leaving(): boolean {
    return this.pending !== null;
  }

  /** Resolves once the last tracked leave settled or timed out (at once when there is none). */
  wait(): Promise<void> {
    return this.pending ?? Promise.resolve();
  }
}
