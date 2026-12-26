import type { EntityId } from '../../core';
import type { CastEndReason, SkillApproachEnd, SkillsError } from './types';

declare module '../../core/events' {
  interface SimEvents {
    /** A cast with `cast_time_s > 0` started (GCD already running, MP not spent yet). */
    'skills.cast_started': {
      entity: EntityId;
      skillId: string;
      target: EntityId;
      castMs: number;
      seq: number;
    };
    /** The running cast completed (`skills.used` follows) or was interrupted. */
    'skills.cast_ended': {
      entity: EntityId;
      skillId: string;
      result: 'completed' | 'interrupted';
      reason?: CastEndReason;
    };
    /**
     * M4.16: a player walks into range to use a skill (also when another walk was replaced by it).
     * Emitted before the first path is planned. R2.2: also right before the run (`dash`) of a player who is in reach already.
     */
    'skills.approach_started': {
      entity: EntityId;
      skillId: string;
      target: EntityId;
      seq: number;
    };
    /** M4.16: that walk (R2.2: the start of that run) is over. `error` only with `refused`. */
    'skills.approach_ended': {
      entity: EntityId;
      skillId: string;
      target: EntityId;
      seq: number;
      end: SkillApproachEnd;
      error?: SkillsError;
    };
    /**
     * A skill executed (instant at use, cast skills at completion): MP spent, cooldown started;
     * emitted BEFORE its effects are applied.
     */
    'skills.used': {
      entity: EntityId;
      skillId: string;
      target: EntityId;
      seq: number;
    };
    /**
     * A damage effect was resolved (emitted BEFORE `applyDamage`, like `combat.attack_resolved`).
     * `killed` = this hit takes `dst` to 0 HP.
     */
    'skills.hit': {
      src: EntityId;
      dst: EntityId;
      skillId: string;
      dmg: number;
      crit: boolean;
      miss: boolean;
      killed: boolean;
      /** R2.1: hit by a mark on the ground, not by a blow aimed at `dst`. */
      mark?: true;
      /** R2.1: what the shield of `dst` takes on top of `dmg`. */
      absorbed?: number;
    };
    /** A heal effect restored HP (after `applyHeal`; not emitted when it restored 0). */
    'skills.healed': {
      src: EntityId;
      dst: EntityId;
      skillId: string;
      amount: number;
    };
    /** A taunt chose this mob (module `ai` switches its fight to `src`). */
    'skills.taunted': {
      src: EntityId;
      mob: EntityId;
      skillId: string;
    };
    /** R2.2: a `blink` moved the character (after `movement.teleported`, before the next effect of the skill). */
    'skills.blinked': {
      entity: EntityId;
      skillId: string;
      from: { x: number; z: number };
      to: { x: number; z: number };
    };
    /**
     * R3: the cooldowns of these buttons (places, never forms) changed without a use: they are over at once (`ready`, `dot.on_end`), or run in
     * full after another answer or a newly learned button.
     */
    'skills.readied': {
      entity: EntityId;
      skillIds: string[];
    };
    /**
     * R3: a skill of a branch reached one of the caster's people around it (a shield, a ward, a light); every pulse of a light says it again.
     * Skills with `target: ally` have their friend in `skills.used`.
     */
    'skills.helped': {
      src: EntityId;
      dst: EntityId;
      skillId: string;
    };
    /** A level-up made skills known (`skillIds` in class order). */
    'skills.learned': {
      entity: EntityId;
      skillIds: string[];
      level: number;
    };
  }
}
