import { defineComponent } from '../../core';

/** A running conversation of a player (M6); at most one. */
export interface NpcSession {
  npcId: string;
  /** The node shown now. */
  node: string;
  /** A `shop` option was chosen: trades with this NPC are allowed (until the session ends). */
  shop: boolean;
  /**
   * The character's first conversation with this NPC since the zone started (condition
   * `first_visit`): it holds until the conversation ends or restarts. Absent = false.
   */
  firstVisit?: boolean;
  /** M6.5: the chests are open at this keeper (until the session ends). Absent = false. */
  chest?: boolean;
  /** M6.5: begun by a click on the chest, nobody has said a word yet: no talk for a quest. Absent = false. */
  silent?: boolean;
}
export const NpcSession = defineComponent<NpcSession>('npc.session');

/** The player walks to an NPC to talk (like `loot.LootApproach`). */
export interface NpcApproach {
  npcId: string;
  /** `seq` of the `npc_interact` (echoed by `path` and `npc.approach_failed`). */
  seq: number;
  /** The path search had no credit: plan again every tick until this time (ms), then give up. */
  retryUntilMs: number | null;
  /** M6.5: opens the chests on arrival instead of the talk. */
  open?: 'chest';
}
export const NpcApproach = defineComponent<NpcApproach>('npc.approach');
