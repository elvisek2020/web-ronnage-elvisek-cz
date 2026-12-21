/**
 * M4.6 (docs/milestones/M4.6.md §7.5): dev-only latency simulation (`?lag=<ms>` under the Vite dev
 * server) to test the steering prediction without a real slow network. Every outgoing `send` and
 * every incoming room message is delayed by half of the round trip, in order. Limitations (documented
 * in docs/modules/client-steer.md): Schema state patches and the Colyseus protocol ping are not
 * delayed (the ping callback is shifted by the full simulated round trip), leave/drop/reconnect
 * events are not delayed either.
 */

/**
 * The room surface the wrapper needs: structurally `RoomLike` of connection.ts (declared here so
 * the two modules do not import each other).
 */
export interface LagRoom {
  onMessage<T>(type: string, callback: (payload: T) => void): unknown;
  onLeave(callback: (code: number) => void): unknown;
  onDrop(callback: (code: number) => void): unknown;
  onReconnect(callback: () => void): unknown;
  leave(consented?: boolean): Promise<number>;
  send(type: string, payload?: unknown): void;
  ping?(callback: (ms: number) => void): void;
}

/** Largest simulated round trip (ms). */
export const MAX_SIMULATED_LAG_MS = 1000;

/**
 * The `?lag=<ms>` round trip of a page address: an integer 0–1000, only in a dev build
 * (`import.meta.env.DEV`); anything else = 0 (off).
 */
export function simulatedLagFromSearch(search: string, dev: boolean): number {
  if (!dev) return 0;
  const raw = new URLSearchParams(search).get('lag');
  if (raw === null || !/^\d{1,4}$/.test(raw)) return 0;
  const ms = Number(raw);
  return ms <= MAX_SIMULATED_LAG_MS ? ms : 0;
}

/** Timer functions of the queue (tests pass fakes). */
export interface LagScheduler {
  now(): number;
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

const defaultScheduler: LagScheduler = {
  now: () => performance.now(),
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/**
 * FIFO of delayed calls: each runs `delayMs` after it was queued, strictly in queue order (one timer
 * for the head, so equal delays can never overtake each other).
 */
export class LagQueue {
  private readonly items: Array<{ due: number; run: () => void }> = [];
  private timer: unknown = null;

  constructor(
    private readonly delayMs: number,
    private readonly scheduler: LagScheduler = defaultScheduler,
  ) {}

  get size(): number {
    return this.items.length;
  }

  push(run: () => void): void {
    this.items.push({ due: this.scheduler.now() + this.delayMs, run });
    this.arm();
  }

  /** Drops everything still queued (room gone). */
  clear(): void {
    this.items.length = 0;
    if (this.timer !== null) this.scheduler.clearTimeout(this.timer);
    this.timer = null;
  }

  private arm(): void {
    if (this.timer !== null) return;
    const head = this.items[0];
    if (!head) return;
    const wait = Math.max(0, head.due - this.scheduler.now());
    this.timer = this.scheduler.setTimeout(() => this.drain(), wait);
  }

  private drain(): void {
    this.timer = null;
    const now = this.scheduler.now();
    while (this.items.length > 0 && (this.items[0]?.due ?? Infinity) <= now) {
      this.items.shift()?.run();
    }
    this.arm();
  }
}

/**
 * Wraps a room so that `send` and every `onMessage` callback run `lagMs / 2` later (in order). The
 * returned room is what the connection keeps; `dispose` drops the queued calls.
 */
export function withSimulatedLag(
  room: LagRoom,
  lagMs: number,
  scheduler: LagScheduler = defaultScheduler,
): LagRoom & { dispose(): void } {
  const half = lagMs / 2;
  const outgoing = new LagQueue(half, scheduler);
  const incoming = new LagQueue(half, scheduler);
  const lagged: LagRoom & { dispose(): void } = {
    onMessage<T>(type: string, callback: (payload: T) => void) {
      return room.onMessage<T>(type, (payload) => incoming.push(() => callback(payload)));
    },
    onLeave: (callback) => room.onLeave(callback),
    onDrop: (callback) => room.onDrop(callback),
    onReconnect: (callback) => room.onReconnect(callback),
    leave: (consented) => {
      lagged.dispose();
      return room.leave(consented);
    },
    send: (type, payload) => outgoing.push(() => room.send(type, payload)),
    dispose() {
      outgoing.clear();
      incoming.clear();
    },
  };
  const ping = room.ping?.bind(room);
  if (ping) {
    lagged.ping = (callback) => ping((ms) => incoming.push(() => callback(ms + lagMs)));
  }
  return lagged;
}
