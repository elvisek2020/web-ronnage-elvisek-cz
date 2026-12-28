import type { EntityId } from '../../core';
import type { ActiveEffectKind, EffectRemoveReason } from './types';

declare module '../../core/events' {
  interface SimEvents {
    /** An effect was put on `entity` (or refreshed: same key already present). */
    'effects.applied': {
      entity: EntityId;
      source: EntityId | null;
      skillId: string;
      key: string;
      kind: ActiveEffectKind;
      expiresAtMs: number;
      refreshed: boolean;
    };
    /** An effect ended (see `EffectRemoveReason`). */
    'effects.removed': {
      entity: EntityId;
      skillId: string;
      key: string;
      kind: ActiveEffectKind;
      reason: EffectRemoveReason;
    };
    /** R3: the bearer of an effect with `tells` fell or was staggered; at most once for every time the effect was put on. */
    'effects.bearer_down': {
      entity: EntityId;
      source: EntityId | null;
      skillId: string;
      index: number;
      how: 'died' | 'staggered';
    };
    /** P6: the bearer of an effect with `passes` died. After `effects.bearer_down`, before the effect is removed. */
    'effects.bearer_fell': {
      entity: EntityId;
      source: EntityId | null;
      skillId: string;
      index: number;
    };
    /**
     * One dot/hot tick. Dot: emitted BEFORE `applyDamage` (like `combat.attack_resolved`), `amount`
     * = damage, `killed` = it takes the bearer to 0. Hot: emitted after `applyHeal`, `amount` = HP
     * restored (ticks restoring 0 HP are not emitted), `killed` false.
     */
    'effects.ticked': {
      entity: EntityId;
      source: EntityId | null;
      skillId: string;
      key: string;
      kind: 'dot' | 'hot';
      amount: number;
      killed: boolean;
      /** R2.1, dot: what the shield of the bearer takes on top of `amount`. */
      absorbed?: number;
    };
  }
}
