/**
 * M6.5 (ADR 0083, docs/modules/chest.md): names and payloads of the module `chest`, frozen in step F0 (`open` of
 * `ChestAction` came with C4).
 */
import type { ChestKind, ChestSnapshot, InventoryItem } from '@ronnage/shared';
import type { EntityId } from '../../core';
import type { ChestMutation } from '../inventory';

export const CHEST_MODULE_ID = 'chest';

/** Player intents (`actor` = the player's entity) = the protocol messages `chest_put`, `chest_take`, …; `loaded` is trusted. */
export const CHEST_COMMANDS = {
  put: 'chest.put',
  take: 'chest.take',
  move: 'chest.move',
  sort: 'chest.sort',
  /** Trusted room command (actor null): the answer to `chest.load_requested`. */
  loaded: 'chest.loaded',
} as const;

export interface ChestTransferPayload {
  npcId: string;
  chest: ChestKind;
  /** At most 40; `to` only with a single line: the place on the other side. */
  lines: Array<{ instanceId: string; qty: number; to?: string }>;
  gold?: number;
}
export interface ChestMovePayload {
  npcId: string;
  chest: ChestKind;
  from: string;
  to: string;
  qty?: number;
}
export interface ChestSortPayload {
  npcId: string;
  chest: ChestKind;
}
export interface ChestLoadedPayload {
  entity: EntityId;
  /** As in the request; the chests are the same at every keeper. */
  npcId: string;
  /** Null = the database did not answer. */
  chests: { own: ChestSnapshot; shared: ChestSnapshot } | null;
}

/** Reasons of a refused or failed move in check order (= protocol `CHEST_REJECT_REASONS`). */
export const CHEST_ERRORS = {
  invalid: 'invalid',
  dead: 'dead',
  no_session: 'no_session',
  out_of_range: 'out_of_range',
  /** A pending change of the player's own (a background one defers the command instead). */
  busy: 'busy',
  /** Putting into the shared chest, also as half of a swap. */
  level_too_low: 'level_too_low',
  not_found: 'not_found',
  equipped: 'equipped',
  not_enough_gold: 'not_enough_gold',
  chest_full: 'chest_full',
  bag_full: 'bag_full',
  /** Over the budget of ledger rows of the account (`balance.chest`). */
  too_fast: 'too_fast',
  /** The chest is not the one the move was planned on. */
  changed: 'changed',
  failed: 'failed',
} as const;
export type ChestError = (typeof CHEST_ERRORS)[keyof typeof CHEST_ERRORS];

/** `open` = the chests could not be read, so they stay closed (`failed`). */
export type ChestAction = 'open' | ChestMutation['action'];

/** What changed in one chest with one committed move. */
export interface ChestChange {
  kind: ChestKind;
  revision: number;
  upserted: InventoryItem[];
  /** Places that are empty now. */
  removed: string[];
  /** Present when it changed. */
  currency?: number;
}
