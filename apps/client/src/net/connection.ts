import { Client } from '@colyseus/sdk';
import {
  COLYSEUS_PATH_PREFIX,
  PROTOCOL_VERSION,
  ZONE_ROOM_NAME,
  type ErrorMessage,
  type JoinOptions,
  type WelcomeMessage,
} from '@ronnage/protocol';
import { SERVER_UNAVAILABLE_KEY, errorCodeOf, errorKeyForCode, isFatalCode } from './errors';

export type ConnectionStatus =
  | { kind: 'connecting' }
  | { kind: 'connected'; serverVersion: string | null }
  /** `retryInMs: null` means the error is fatal and the client will not retry. */
  | { kind: 'disconnected'; errorKey: string; retryInMs: number | null };

/** The subset of the Colyseus SDK room the client uses (keeps the connection testable). */
export interface RoomLike {
  onMessage<T>(type: string, callback: (payload: T) => void): unknown;
  onLeave(callback: (code: number) => void): unknown;
  onDrop(callback: (code: number) => void): unknown;
  onReconnect(callback: () => void): unknown;
  leave(consented?: boolean): Promise<number>;
}

export interface ClientLike {
  joinOrCreate(roomName: string, options: JoinOptions): Promise<RoomLike>;
}

export interface ConnectionOptions {
  endpoint: string;
  onStatus: (status: ConnectionStatus) => void;
  createClient?: (endpoint: string) => ClientLike;
  /** Returns [0, 1); jitters reconnect delays so clients do not reconnect in lockstep. */
  random?: () => number;
}

const RETRY_BASE_MS = 1_000;
const RETRY_MAX_MS = 15_000;

/** Exponential backoff with jitter: attempt 0 waits 0.5-1 s, capped at RETRY_MAX_MS. */
export function retryDelayMs(attempt: number, random: () => number = Math.random): number {
  const ceiling = Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** attempt);
  return Math.round(ceiling * (0.5 + random() * 0.5));
}

/** Colyseus endpoint behind the public entrypoint (nginx in prod, Vite proxy in dev). */
export function colyseusEndpoint(origin: string): string {
  return `${origin}${COLYSEUS_PATH_PREFIX}`;
}

/**
 * Keeps the client joined to the zone room: joins with the protocol version, reports status
 * changes and rejoins with backoff. Transient drops are first handled by the SDK's own
 * reconnection; a fatal error (outdated client) stops all retries.
 */
export class ZoneConnection {
  private readonly client: ClientLike;
  private readonly random: () => number;
  private room: RoomLike | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private attempt = 0;
  private stopped = true;
  /**
   * Bumped by every start()/stop(). A join that resolves after its generation ended (stop, or
   * stop + start while it was in flight) leaves its room instead of adopting it, so there is
   * never more than one live room or retry loop.
   */
  private generation = 0;

  constructor(private readonly options: ConnectionOptions) {
    const createClient = options.createClient ?? ((endpoint: string) => new Client(endpoint));
    this.client = createClient(options.endpoint);
    this.random = options.random ?? Math.random;
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.attempt = 0;
    void this.join(++this.generation);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.generation++;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    const room = this.room;
    this.room = null;
    if (room) await room.leave(true);
  }

  private async join(generation: number): Promise<void> {
    this.options.onStatus({ kind: 'connecting' });
    let room: RoomLike;
    try {
      room = await this.client.joinOrCreate(ZONE_ROOM_NAME, { protocolVersion: PROTOCOL_VERSION });
    } catch (error) {
      if (generation !== this.generation) return;
      const code = errorCodeOf(error);
      this.fail(errorKeyForCode(code), isFatalCode(code));
      return;
    }
    if (generation !== this.generation) {
      await room.leave(true);
      return;
    }
    this.room = room;
    this.attempt = 0;
    this.watch(room);
    this.options.onStatus({ kind: 'connected', serverVersion: null });
  }

  private watch(room: RoomLike): void {
    let serverError: ErrorMessage | null = null;

    room.onMessage('welcome', (message: WelcomeMessage) => {
      if (this.room === room) {
        this.options.onStatus({ kind: 'connected', serverVersion: message.serverVersion });
      }
    });
    room.onMessage('error', (message: ErrorMessage) => {
      serverError = message;
    });
    room.onDrop(() => {
      if (this.room === room) this.options.onStatus({ kind: 'connecting' });
    });
    room.onReconnect(() => {
      if (this.room === room) this.options.onStatus({ kind: 'connected', serverVersion: null });
    });
    // Close codes here are Colyseus' own (e.g. 4001 = server shutdown), not protocol error codes;
    // the reason for an application-level kick arrives first as an `error` message.
    room.onLeave(() => {
      if (this.room !== room) return;
      this.room = null;
      if (serverError) this.fail(serverError.i18nKey, isFatalCode(serverError.code));
      else this.fail(SERVER_UNAVAILABLE_KEY, false);
    });
  }

  private fail(errorKey: string, fatal: boolean): void {
    if (this.stopped) return;
    if (fatal) {
      this.stopped = true;
      this.options.onStatus({ kind: 'disconnected', errorKey, retryInMs: null });
      return;
    }
    const retryInMs = retryDelayMs(this.attempt++, this.random);
    const generation = this.generation;
    this.options.onStatus({ kind: 'disconnected', errorKey, retryInMs });
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.join(generation);
    }, retryInMs);
  }
}
