/**
 * M4.16 (protocol v11, ADDITIVE, docs/milestones/M4.16.md §P): how the server keeps up, for the
 * performance monitor of staff. Sent by the room to connections whose account is gm or admin at most
 * every `SERVER_PERF_INTERVAL_MS`, never to a player.
 */

export const SERVER_PERF_INTERVAL_MS = 2000;

/** S->C `server_perf` (staff only): the ticks since the last one. */
export interface ServerPerfMessage {
  /** Mean and longest step (ms). */
  tickMs: number;
  tickMaxMs: number;
  /** Time a step may take (ms) at the current tick rate. */
  budgetMs: number;
  /** Players (M4.19: without bots) and mobs of the whole zone. */
  players: number;
  mobs: number;
  /**
   * M4.19 (additive): CPU of the server process since the last message (100 = one core), its resident
   * memory in MiB and the bots in the zone. Absent on an older server.
   */
  cpuPct?: number;
  rssMb?: number;
  bots?: number;
}

/** S->C messages of this file, merged at the END of `ServerMessages`. */
export interface ServerPerfServerMessages {
  server_perf: ServerPerfMessage;
}
