/**
 * The websockets before the zone takes them (docs/modules/host.md, "Hlídač spojení"). Nothing in the room knows these
 * connections, so rooms/connection-guard.ts cannot count them.
 *
 * Colyseus answers every message of an address without a room (its measuring of latency, which the game does not use)
 * without a limit and without an account: such an address is refused before the handshake. And whoever waits with the
 * token of a connection that still lives may wait forever: a socket no room took in time ends.
 */
import type { IncomingMessage } from 'node:http';
import { WebSocketTransport } from '@colyseus/ws-transport';
import type { ServerMetrics } from './metrics';

/** Colyseus itself lets a seat and a return wait 15 s; the rest is for a slow database. */
export const JOIN_DEADLINE_MS = 30_000;

/** What is used of a socket of `ws`, which is a dependency of Colyseus and brings no types here. */
interface Socket {
  once(event: 'close', listener: () => void): void;
  on(event: 'newListener', listener: (event: string | symbol) => void): void;
  terminate(): void;
}

/** `/<process>/<room>?sessionId=…`, read the way Colyseus reads it. */
export function isRoomAddress(address: string | undefined): boolean {
  const url = URL.parse(`ws://server${address ?? '/'}`);
  return (
    url !== null &&
    /\/[\w-]+\/[\w-]+$/.test(url.pathname) &&
    Boolean(url.searchParams.get('sessionId'))
  );
}

export class GameTransport extends WebSocketTransport {
  constructor(metrics: ServerMetrics, joinDeadlineMs = JOIN_DEADLINE_MS) {
    super({
      verifyClient: (
        { req }: { req: IncomingMessage },
        answer: (accepted: boolean, status?: number) => void,
      ) => answer(isRoomAddress(req.url), 400),
    });
    // Before the listener of Colyseus, which hands the socket to the room.
    this.wss.prependListener('connection', (socket: Socket) => {
      const timer = setTimeout(() => {
        metrics.connections.cuts.inc({ reason: 'not_joined' });
        socket.terminate();
      }, joinDeadlineMs);
      timer.unref();
      const done = () => clearTimeout(timer);
      socket.once('close', done);
      // The room listens to a client only once it has taken it.
      socket.on('newListener', (event) => {
        if (event === 'message') done();
      });
    });
  }
}
