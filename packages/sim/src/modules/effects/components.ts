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

/** R2.1: nobody can stagger the entity again before then (`balance.skills.stagger_immune_s` after the last one ended). */
export interface StaggerGuard {
  untilMs: number;
}
export const StaggerGuard = defineComponent<StaggerGuard>('effects.stagger_guard');
