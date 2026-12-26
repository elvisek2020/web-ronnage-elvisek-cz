import type { EntityId } from '../../core';
import type { ChainState, EventOutcome, EventPhase, EventRewardPlan, XpBoostSource } from './types';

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
      /** R2.3: set for a step of a chain (`eventId` is the chain), here and in `events.ended`. */
      step?: string;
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
      /** Characters with a planned reward (an invasion: success only, else 0). */
      eligible: number;
      step?: string;
    };
    /**
     * At success, for a step of a chain also after a failure: every planned reward (characterId ascending). `step` and
     * `outcome` only for a chain; an invasion that pays was always won.
     */
    'events.rewards_planned': {
      runId: number;
      eventId: string;
      rewards: EventRewardPlan[];
      step?: string;
      outcome?: 'success' | 'failure';
    };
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
      /** R2.3 `EventRewardPlan.partial`. */
      partial?: true;
    };
    /** A held reward expired (`reward.hold_s`) before its character came back. */
    'events.reward_forfeited': { runId: number; eventId: string; characterId: string };
    /**
     * R2.3: a point of the object of a step was used up (a fire is out) by these players; `left` more to go. After the
     * points were earned.
     */
    'events.object_used': {
      runId: number;
      eventId: string;
      step: string;
      objectId: string;
      point: number;
      entities: EntityId[];
      left: number;
    };
    /** R2.3: a step of a chain is decided (the rewards come after `events.chain_saved`). */
    'events.chain_step_ended': {
      chainId: string;
      step: string;
      runId: number;
      outcome: EventOutcome;
    };
    /**
     * R2.3: what survives a restart changed; the host stores it. With `awaited` the ended step stands still until
     * `events.chain_saved {saveId}` comes, at most `CHAIN_SAVE_WAIT_MS`.
     */
    'events.chain_changed': {
      chainId: string;
      saveId: number;
      awaited: boolean;
      state: ChainState;
    };
    /** R2.3: nobody answered in time, the chain goes on in memory; a crash now may repeat the step and pay it again. */
    'events.chain_unsaved': { chainId: string; saveId: number };
    /** R2.3: an aftermath began, or ended (`aftermath` null). */
    'events.aftermath_changed': {
      chainId: string;
      aftermath: string | null;
      untilMs: number | null;
    };
    /** The effective XP factor changed (`events.set_xp_boost`). */
    'events.xp_boost_changed': {
      factor: number;
      previous: number;
      source: XpBoostSource | null;
    };
  }
}
