/**
 * M6.5 (docs/modules/client-host.md): the time of the world, which is the clock of the server (epoch ms). A computer
 * whose clock is wrong would see another sky and people elsewhere on their way than everybody else. The offset is 0
 * until somebody syncs it. It lives as long as the page: the next visit goes on with what is known.
 */
export interface Clock {
  worldMs(): number;
}

export class WorldClock implements Clock {
  private offsetMs = 0;

  readonly worldMs = (): number => Date.now() + this.offsetMs;

  /** The server said its time; `receivedAtMs` = `Date.now()` when the message came. */
  sync(serverWorldMs: number, receivedAtMs: number): void {
    this.offsetMs = serverWorldMs - receivedAtMs;
  }
}
