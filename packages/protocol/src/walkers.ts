/**
 * M6.5 (ADR 0085, docs/milestones/M6.5.md §3.3): people who walk. Where a walker is follows from the time, its route in
 * the content (`bundle.walks`) and two numbers of the server; both sides ask `walkPoseAt` of @ronnage/shared. Additive
 * in v11.
 *
 * Sent by the server feature `walkers`, read by the client feature of the same name (docs/modules/walkers.md).
 */

/** What the server knows about a walker beyond its timetable (`WalkerState` of @ronnage/shared). */
export interface WalkerEntry {
  npcId: string;
  /** How late it is (ms), never negative. */
  delayMs: number;
  /** World time at which somebody stopped it; absent = it walks. */
  heldAtMs?: number;
}

/**
 * S->C `walkers`: all walkers of the zone, to the owner after every `self` and to everybody when the clock of the server
 * was set right by 250 ms or more. It always counts as a whole, also with an older `worldMs` than the known one.
 */
export interface WalkersMessage {
  /** Epoch time of the server (ms); the clock of the client follows it, never the clock of the computer. */
  worldMs: number;
  list: WalkerEntry[];
}

/**
 * S->C `walker_state` (the whole zone): stopped, going on, caught up. At most one per walker and second, the last state
 * wins. An older `worldMs` than the known one is ignored.
 */
export interface WalkerStateMessage {
  worldMs: number;
  npcId: string;
  delayMs: number;
  /** Null = it walks (again). */
  heldAtMs: number | null;
}

/** Extended by `ServerMessages` (server-messages.ts). */
export interface WalkerServerMessages {
  walkers: WalkersMessage;
  walker_state: WalkerStateMessage;
}

/** Shortest time between two `walker_state` of the same walker. */
export const WALKER_STATE_INTERVAL_MS = 1000;
