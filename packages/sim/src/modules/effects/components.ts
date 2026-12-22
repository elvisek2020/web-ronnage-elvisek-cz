import { defineComponent } from '../../core';
import type { ActiveEffect } from './types';

/**
 * M7: active timed effects of an entity, ordered by `appliedAtMs` then `key` (deterministic).
 * Removed when empty. Owned by `effects` (write only through its API).
 */
export interface ActiveEffects {
  list: ActiveEffect[];
}
export const ActiveEffects = defineComponent<ActiveEffects>('effects.active');
