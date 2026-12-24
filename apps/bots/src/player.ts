/** M4.19: one bot in the game as the fleet sees it, whatever its brain (`life/`, `load/`). */
import type { EndReason } from './outcome';

export interface Login {
  readonly ok: true;
  readonly accessToken: string;
  readonly characterId: string;
}

export interface PlayerHooks {
  /** Fresh access token and the character; it never rejects. */
  session(): Promise<Login | { readonly ok: false; readonly reason: EndReason }>;
  /** It is in the game. */
  playing(): void;
  /** The join failed or the connection ended without `stop()`; at most once. */
  ended(reason: EndReason): void;
}

/** One connection from its join to its end; the fleet makes a new one for every try. */
export interface BotPlayer {
  /** Resolves when it plays or has failed; never rejects. */
  start(): Promise<void>;
  /** Consented leave. */
  stop(): Promise<void>;
  /** May leave now without looking strange. */
  readonly calm: boolean;
}

export type BotMode = 'life' | 'load';

/** Makes the player of a slot; `plan` data (place, regions) are read by the player when it needs them. */
export type PlayerFactory = (mode: BotMode, slot: number, hooks: PlayerHooks) => BotPlayer;
