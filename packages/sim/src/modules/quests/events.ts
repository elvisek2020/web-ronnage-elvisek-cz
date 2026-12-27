import type { EntityId } from '../../core';
import type { QuestTurnInFailure, SimQuestUseEndReason } from './types';

declare module '../../core/events' {
  interface SimEvents {
    /** M6.1: a quest or contract entered the log (the room inserts its row). */
    'quests.accepted': { entity: EntityId; questId: string; period: string };
    /** M6.1: an objective of the current stage moved on (never `deliver`: it is read from the bag). */
    'quests.progressed': {
      entity: EntityId;
      questId: string;
      objective: string;
      have: number;
      need: number;
    };
    /**
     * M4.18: the count of a rare hunt (`QuestProgress.hunt`) moved: up by a kill (`called` = the rare mob comes now), down
     * when the called mob died.
     */
    'quests.hunt_counted': { entity: EntityId; questId: string; mobId: string; called: boolean };
    /** M6.1: every objective of a stage is done and the next one began. */
    'quests.stage_changed': { entity: EntityId; questId: string; stage: number };
    /** M6.1: the last stage is done. Not emitted for a stage with `deliver`. */
    'quests.ready': { entity: EntityId; questId: string };
    /** M6.1: removed from the log by the player (the room deletes the row). */
    'quests.abandoned': { entity: EntityId; questId: string; period: string };
    /**
     * M6.1: the XP of a completion went into the character's level: right after its commit, or from
     * `quests.restore` for an unpaid row. At most once per character, quest and period; also with
     * `xp` 0 or at the level cap. The room marks the row together with the next saved level.
     */
    'quests.xp_granted': {
      entity: EntityId;
      characterId: string;
      questId: string;
      period: string;
      xp: number;
      sp: number;
    };
    /**
     * M6.1: finished; after `quests.xp_granted` of the same completion. For XP paid by a restore
     * `currency` is 0 and `items` empty (they came with the transaction).
     */
    'quests.completed': {
      entity: EntityId;
      characterId: string;
      questId: string;
      period: string;
      xp: number;
      sp: number;
      currency: number;
      items: Array<{ itemId: string; qty: number }>;
      /** `followUpOf` of @ronnage/shared: the quest it opened, else null. */
      next: string | null;
    };
    /** M6.1: an accepted `quests.turn_in` failed; the quest is unchanged in the log. */
    'quests.turn_in_failed': {
      entity: EntityId;
      questId: string;
      reason: QuestTurnInFailure;
      /** With `bag_full`: bag places missing. */
      slotsNeeded?: number;
    };
    'quests.use_started': { entity: EntityId; objectId: string; castMs: number; endsAtMs: number };
    /** M6.1: with `done` the point is already counted (its `quests.progressed` came before). */
    'quests.use_ended': { entity: EntityId; objectId: string; reason: SimQuestUseEndReason };
    /** P3: somebody who only lit the lamps got thanks for it (`zone.lamps[].thanks`); the XP is in the level already. */
    'quests.lamps_thanked': { entity: EntityId; noticeKey: string; xp: number; sp: number };
    /**
     * M6.1: the DB knows more than the log (`already_claimed`). The log is closed (`unknown`) until the
     * room has read the rows again and sent a complete `quests.restore`.
     */
    'quests.resync': { entity: EntityId };
  }
}
