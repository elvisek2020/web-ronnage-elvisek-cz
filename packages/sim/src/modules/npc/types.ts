/**
 * M6 (ADR 0049, docs/milestones/M6.md §9.1): types of the `npc` module. FINAL CONTRACT (designer,
 * step 0): commands, payloads, reasons and events are frozen; the bodies are W1's.
 */

export const NPC_MODULE_ID = 'npc';

/** Command types. Player intents: interact, choose, close (`actor` = the player's entity). */
export const NPC_COMMANDS = {
  /** `npc_interact {npcId, seq?}`: open the dialogue, or walk to the NPC first. */
  interact: 'npc.interact',
  /** `npc_choose {npcId, node, option}`. */
  choose: 'npc.choose',
  /** `npc_close {}`; ok without a conversation. */
  close: 'npc.close',
  /**
   * Trusted room command (actor null) `{entity}`: ends a conversation with `cancelled` and drops an
   * approach (takeover, reconnection, linger, maintenance drain). No-op without either.
   */
  cancel: 'npc.cancel',
} as const;

/** M6.5 (ADR 0085): trusted commands of people who walk (walk-system.ts). */
export const NPC_WALK_COMMANDS = {
  /**
   * `{epochMs}` (actor null), when the room begins and every 60 s: what time it is. The first one and every error above
   * `balance.npc.walk.clock_jump_s` count at once, a smaller error glides. Without it the offset is 0.
   */
  worldClock: 'npc.world_clock',
} as const;
export interface NpcWorldClockPayload {
  epochMs: number;
}

export interface NpcInteractPayload {
  npcId: string;
  seq?: number;
  /** M6.5: straight to the chests of a keeper. Whoever keeps none is talked to as ever. */
  open?: 'chest';
}
export interface NpcChoosePayload {
  npcId: string;
  node: string;
  option: string;
}
export type NpcClosePayload = Record<string, never>;
export interface NpcCancelPayload {
  entity: number;
}

/**
 * `CommandResult.reason` codes of `npc.interact` in check order, also `npc.approach_failed.reason`.
 * The names equal protocol `NPC_REJECT_REASONS` (`forbidden` and unknown codes → `invalid`).
 */
export const NPC_ERRORS = {
  /** No actor / not a living-world player character, malformed payload, unknown node or option. */
  invalid: 'invalid',
  /** The NPC is not placed in the actor's zone. */
  not_found: 'not_found',
  dead: 'dead',
  /** Channelling a waystone jump. */
  travelling: 'travelling',
  in_combat: 'in_combat',
  /** Beyond `approach_max_m`, or `planMove`: `too_far`, `detour`, `out_of_bounds`. */
  too_far: 'too_far',
  /** `planMove`: `held` (seated and out of `talk_range_m`). */
  sitting: 'sitting',
  /** `planMove`: `immobile` (rooted). */
  immobile: 'immobile',
  /** `planMove`: `blocked`, `unreachable`; or `busy` for more than a second. */
  unreachable: 'unreachable',
  /** `npc.cancel` with an actor. */
  forbidden: 'forbidden',
  /** M6.5: a walker on the road that cannot be stopped for a while (checked right after `too_far`). */
  walking_on: 'walking_on',
} as const;
export type NpcError = (typeof NPC_ERRORS)[keyof typeof NPC_ERRORS];

/** Why a conversation ended (= protocol `NPC_CLOSE_REASONS`). */
export const SIM_NPC_CLOSE_REASONS = [
  'ended',
  'left',
  'attacked',
  'action',
  'died',
  'cancelled',
  // M6.5: a walker was held for too long and went on.
  'walked_on',
] as const;
export type SimNpcCloseReason = (typeof SIM_NPC_CLOSE_REASONS)[number];
