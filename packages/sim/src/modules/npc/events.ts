import type { EntityId } from '../../core';
import type { NpcError, SimNpcCloseReason } from './types';

declare module '../../core/events' {
  interface SimEvents {
    /**
     * M6: show this node to the character (`npc_dialogue`; the visible options come from
     * `dialogueViewOf`). `first` = the node that opened the conversation. Also emitted again when
     * the character interacts with the NPC it already talks to (the conversation restarts).
     */
    'npc.dialogue': { entity: EntityId; npcId: string; node: string; first: boolean };
    /** M6: a conversation opened; once per session, right after its first `npc.dialogue` (M6.1). */
    'npc.talked': { entity: EntityId; npcId: string };
    /** M6: an accepted `npc.choose`, before its effect. */
    'npc.option_chosen': { entity: EntityId; npcId: string; node: string; option: string };
    /** M6: an option of kind `shop` opened the trade (`shop_open`). */
    'npc.shop_opened': { entity: EntityId; npcId: string; shopId: string };
    /**
     * M6.5 (ADR 0083): a keeper opened the chests, by an option of kind `chest`, or straight away (`open: 'chest'`): then
     * `first`, the conversation began with it, without `npc.dialogue`, and it does not count as a first visit. Whoever ends
     * something at `npc.dialogue` with `first` ends it here, too.
     */
    'npc.chest_opened': { entity: EntityId; npcId: string; first: boolean };
    /** M6: the conversation (and its trade) ended; the entity still exists. */
    'npc.closed': { entity: EntityId; npcId: string; reason: SimNpcCloseReason };
    /**
     * M6: an accepted `npc.interact` failed on the way (combat, no path within a second, the walk
     * ended short). Server: `npc_rejected`. A walk the player replaced ends silently.
     */
    'npc.approach_failed': {
      entity: EntityId;
      npcId: string;
      reason: NpcError;
      seq: number;
    };
    /** M6.5: somebody who walks was stopped, goes on or has caught up (`walkersOf`); server: `walker_state`. */
    'npc.walker_changed': { npcId: string };
  }
}
