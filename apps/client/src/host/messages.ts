/**
 * M4.20 (ADR 0082, docs/modules/client-host.md): messages of the server a feature reads itself. The connection hands
 * them over for the current room only, `parse` drops what has a wrong shape (`net/*-messages.ts`).
 */
import type { ServerMessages } from '@ronnage/protocol';

export interface MessageRoute<T> {
  readonly parse: (value: unknown) => T | null;
  readonly handle: (message: T) => void;
}

export const on = <T>(
  parse: (value: unknown) => T | null,
  handle: (message: T) => void,
): MessageRoute<T> => ({ parse, handle });

/** Each message has one feature at most. The core may read it too, then it is first (`gm_result`: chat and panel). */
export type MessageRoutes = {
  readonly [K in keyof ServerMessages]?: MessageRoute<ServerMessages[K]>;
};

/** What the connection gets: by the type of the message, what to do with its payload. */
export type RawRoutes = ReadonlyMap<string, (payload: unknown) => void>;

/**
 * Messages the core reads (`net/connection.ts`) and passes on itself, because the place matters: a person hears of a
 * `path` before the figure starts to walk, the shop of a delta once the bag is up to date. `combat_events` and `effects` only have more than one listener.
 */
export type HeardMessage = 'path' | 'combat_events' | 'effects' | 'died' | 'inventory_delta';
export type HeardMessages = {
  readonly [K in HeardMessage]?: (message: ServerMessages[K]) => void;
};
