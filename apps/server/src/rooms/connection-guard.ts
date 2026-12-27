/**
 * What one connection may cost the server (docs/modules/host.md, "Hlídač spojení"). Colyseus keeps every answer a
 * client does not take, without a limit: in `_enqueuedMessages` until the client confirms its join, in the buffer of
 * the socket when it stops reading. Once a second the guard adds both up for every connection of the room, those that
 * still join included, and ends the one that holds too much, never confirms, or speaks frames the game does not have.
 * What never gets as far as the room is up to transport.ts.
 *
 * It ends the socket (`terminate`), never `client.leave`: a close frame would wait behind the full buffer. For the
 * room that is an ordinary lost connection, so the character may come back or lingers as after any other.
 */
import { type Client, ClientState, Protocol, type Room } from '@colyseus/core';
import type { Logger } from '../logger';
import type { ServerMetrics } from '../metrics';
import type { ConnectionCut } from '../metrics/connection-metrics';

/** Far above an honest client: docs/modules/host.md has the measured numbers. */
export const MAX_HELD_BYTES = 4 * 1024 * 1024;
/** The SDK confirms by itself as soon as it reads the answer to the join. */
export const CONFIRM_DEADLINE_MS = 10_000;
const SWEEP_MS = 1000;
/**
 * Memory of one write that waits in a socket, besides its bytes. A frame is two writes and costs about 430 B even
 * when it carries one byte (measured, Node 26): an answer to a ping must not count as three bytes.
 */
const WAITING_WRITE_BYTES = 256;

/** The lower bits of the first byte are the code, the upper ones modifiers (`PROTOCOL_CODE_MASK` of Colyseus). */
const CODE_MASK = 31;
/**
 * Frames of Colyseus no client of this game sends. They pass by the limits per message type, and an answer to a
 * request repeats what was asked.
 */
const UNUSED_FRAMES: ReadonlySet<number> = new Set([
  Protocol.ROOM_REQUEST,
  Protocol.ROOM_DATA_BYTES,
]);

/** The socket behind a client (`ws`). */
interface Socket {
  readonly bufferedAmount: number;
  readonly readyState: number;
  /** Private in `ws`, and the count of waiting writes private in Node; the same test fails without them. */
  readonly _socket?: { readonly _writableState?: { readonly pendingcb?: number } } | null;
  terminate(): void;
}

/** Private in the types of Colyseus; test/connection-guard.test.ts fails when it changes. */
interface RoomInside {
  _onMessage: (client: Client, frame: Uint8Array) => void;
}

/** What waits for the confirmation of a join; private too, and gone after it. */
interface Queueing {
  readonly _enqueuedMessages?: readonly Uint8Array[];
}

const OPEN = 1;
const socketOf = (client: Client): Socket => client.ref as unknown as Socket;

/** Memory the server keeps for a client. */
export function heldBytes(client: Client): number {
  const socket = socketOf(client);
  const writes = socket._socket?._writableState?.pendingcb ?? 0;
  let bytes = socket.bufferedAmount + writes * WAITING_WRITE_BYTES;
  for (const waiting of (client as Queueing)._enqueuedMessages ?? []) {
    bytes += waiting.byteLength + WAITING_WRITE_BYTES;
  }
  return bytes;
}

/** Once, in `onCreate`: before the first client. */
export function guardConnections(room: Room, metrics: ServerMetrics, log: Logger): void {
  const ended = new WeakSet<Client>();
  /** How long the server has been waiting for a confirmation, without the time it stood still itself. */
  const joiningFor = new WeakMap<Client, number>();

  const cut = (client: Client, reason: ConnectionCut): void => {
    ended.add(client);
    metrics.connections.cuts.inc({ reason });
    log.warn(
      { sessionId: client.sessionId, reason, heldBytes: heldBytes(client) },
      'connection ended by the server',
    );
    socketOf(client).terminate();
  };

  const inside = room as unknown as RoomInside;
  const onMessage = inside._onMessage;
  // Colyseus binds `this._onMessage` for every client that joins.
  inside._onMessage = function (client, frame) {
    // One read of the socket may bring many frames: nothing of an ended connection counts any more.
    if (ended.has(client)) return;
    // Colyseus asked it to close and still reads for up to 30 s; every broken message would be a stack in the log.
    if (socketOf(client).readyState !== OPEN) return;
    if (frame.length > 0 && UNUSED_FRAMES.has(frame[0]! & CODE_MASK)) cut(client, 'unused_frame');
    else onMessage.call(room, client, frame);
  };

  let lastSweep = performance.now();
  room.clock.setInterval(() => {
    const now = performance.now();
    // After a pause of the process a confirmation may lie unread in the socket: the pause counts as one sweep.
    const passed = Math.min(now - lastSweep, 2 * SWEEP_MS);
    lastSweep = now;
    // A copy: an ended client may leave the list at once.
    for (const client of [...room.clients]) {
      if (ended.has(client)) continue;
      if (heldBytes(client) > MAX_HELD_BYTES) {
        cut(client, 'held_bytes');
        continue;
      }
      if (client.state !== ClientState.JOINING) continue;
      const before = joiningFor.get(client);
      const waited = before === undefined ? 0 : before + passed;
      joiningFor.set(client, waited);
      if (waited >= CONFIRM_DEADLINE_MS) cut(client, 'unconfirmed');
    }
  }, SWEEP_MS);
}
