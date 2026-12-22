import type { EntityId } from '../../core';
import type { EventOutcome, EventPhase, EventRewardPlan, XpBoostSource } from './types';

declare module '../../core/events' {
  interface SimEvents {
    /**
     * The run's phase changed (`announced` on start, `running` with the first wave, `success` /
     * `failure`, `ended` after the result display or a stop). `deadlineMs` like `EventRunView`
     * (absent for `ended`). The server re-broadcasts `event_state` and records the run.
     */
    'events.phase_changed': {
      runId: number;
      eventId: string;
      phase: EventPhase;
      wave: number;
      waves: number;
      deadlineMs?: number;
      outcome?: EventOutcome;
    };
    /** A wave started spawning (`count` = all mobs of the wave, also those queued by `max_alive`). */
    'events.wave_started': {
      runId: number;
      eventId: string;
      wave: number;
      waves: number;
      count: number;
    };
    /** An invasion mob was created (after `spawn.mob_spawned` of the same entity). */
    'events.mob_spawned': { entity: EntityId; runId: number; wave: number };
    /** An invasion mob died (after `spawn.mob_killed`) or was removed; `mobsLeft` after it. */
    'events.mob_gone': {
      entity: EntityId;
      runId: number;
      reason: 'killed' | 'removed';
      mobsLeft: number;
    };
    /**
     * The run ended (right before `events.phase_changed` with `ended`, or at success/failure for the
     * statistics). Emitted ONCE per run, when the outcome is known: success, failure, stopped,
     * aborted.
     */
    'events.ended': {
      runId: number;
      eventId: string;
      outcome: EventOutcome;
      waves: number;
      /** Waves fully defeated. */
      wavesCleared: number;
      /** Characters with points > 0. */
      contributors: number;
      /** Characters with a planned reward (success only, else 0). */
      eligible: number;
    };
    /** At success: every planned reward (characterId ascending). */
    'events.rewards_planned': { runId: number; eventId: string; rewards: EventRewardPlan[] };
    /**
     * A reward was delivered: XP/SP granted (`progression.grantXp`), currency + items committed by
     * the InventoryService (ledger reason `event_reward`). Exactly once per character and run.
     */
    'events.reward_delivered': {
      runId: number;
      eventId: string;
      characterId: string;
      entity: EntityId;
      xp: number;
      sp: number;
      currency: number;
      items: Array<{ itemId: string; qty: number }>;
      /** The rolled item did not fit into the bag (the rest came). */
      itemsForfeited: boolean;
      /** The inventory transaction failed `REWARD_MAX_ATTEMPTS` times: XP only. */
      inventoryFailed: boolean;
      /**
       * The inventory part finished while the character was away and it did not come back within
       * `reward.hold_s`: no XP/SP was granted (`xp`/`sp` are 0, `entity` is 0).
       */
      xpForfeited: boolean;
    };
    /** A held reward expired (`reward.hold_s`) before its character came back. */
    'events.reward_forfeited': { runId: number; eventId: string; characterId: string };
    /** The effective XP factor changed (`events.set_xp_boost`). */
    'events.xp_boost_changed': {
      factor: number;
      previous: number;
      source: XpBoostSource | null;
    };
  }
}
