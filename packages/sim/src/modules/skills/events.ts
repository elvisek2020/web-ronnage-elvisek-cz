import type { EntityId } from '../../core';
import type { CastEndReason } from './types';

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
    /** A level-up made skills known (`skillIds` in class order). */
    'skills.learned': {
      entity: EntityId;
      skillIds: string[];
      level: number;
    };
  }
}
