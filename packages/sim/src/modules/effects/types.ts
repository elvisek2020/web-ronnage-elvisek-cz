/**
 * M7 (ADR 0031, docs/milestones/M7.md §6.2): types of the `effects` module.
 * FINAL CONTRACT (designer): ids, payloads, reasons. Bodies of api/systems/subscriptions are W1's.
 */
import type { ModifierStat } from '@ronnage/content-schema';
import type { EntityId } from '../../core';

/** Module id: `Immobile.by` of a root and the `setSpeedFactor` / `setRegenFactor` source. */
export const EFFECTS_MODULE_ID = 'effects';

/** R2.1: what holds somebody in place and `cleanse` takes off (content `cleanse.what`). */
export type Hold = 'root' | 'slow';

/** Kinds of timed effects (protocol `EFFECT_KINDS`). */
export type ActiveEffectKind = 'buff' | 'debuff' | 'dot' | 'hot';

/**
 * What `applyEffect` puts on an entity (built by `skills` from a skill effect; amounts already
 * computed and snapshotted). `key` identity = `${skillId}#${index}`: applying the same key again
 * refreshes the effect (new numbers and times, `refreshed: true`), whoever the source is.
 */
export interface EffectSpec {
  skillId: string;
  /** Index of the effect in the skill's `effects` list. */
  index: number;
  kind: ActiveEffectKind;
  /** Caster (credit for dot kills, heal source); null for environment/tests. */
  source: EntityId | null;
  /** Buff/debuff: `duration_s × 1000`; dot/hot: `ticks × intervalMs`. */
  durationMs: number;
  /** Buff/debuff modifiers (empty for dot/hot). */
  modifiers: readonly { stat: ModifierStat; factor: number }[];
  /** Debuff root. */
  root: boolean;
  /** R2.1: a debuff that takes the whole creature: no walking, blows or skills. */
  stagger?: true;
  /**
   * D2: a debuff that only stops the creature: like a stagger it neither walks, strikes nor begins a skill. But nobody gains by it: it is no stagger for
   * `only_if.or_staggered`, `tells` and `StaggerGuard`, so a real one can follow at once.
   */
  halts?: true;
  /** R3: this stagger comes even when the bearer rests from the last one (a guardian kneels for his broken cast). */
  sure?: true;
  /** R3: `effects.bearer_down` tells when the bearer falls or staggers while the effect lasts, once. */
  tells?: true;
  /** D2: no message about effects names this one; whoever put it on tells of it himself, to whom it concerns. */
  untold?: true;
  /** P6: `effects.bearer_fell` tells when the bearer dies with the effect; unlike `tells` no stagger uses it up. */
  passes?: true;
  /**
   * P6: a buff that takes the first auto-attack that hits, once (`spendSwallow`): who promised it and until when. The same buff from somebody who
   * promises nothing leaves it as it was.
   */
  swallows?: { readonly by: EntityId; readonly untilMs: number };
  /** P6: a buff with which the next cast lands at once (`skills`). */
  swift?: true;
  /** R2.1: a buff that keeps roots and slowness away while it lasts. */
  immune?: readonly Hold[];
  /** Dot/hot: HP per tick (snapshotted, `periodicAmount`); 0 otherwise. */
  perTick: number;
  /** Dot/hot: number of ticks; 0 otherwise. */
  ticks: number;
  /** Dot/hot: ms between ticks (first tick one interval after application); 0 otherwise. */
  intervalMs: number;
}

/** One effect on an entity (component `effects.active`). */
export interface ActiveEffect extends EffectSpec {
  key: string;
  appliedAtMs: number;
  expiresAtMs: number;
  /** Dot/hot: `clock.nowMs` of the next tick (Infinity for buff/debuff). */
  nextTickMs: number;
  /** Dot/hot: ticks still to come. */
  ticksLeft: number;
}

/**
 * Why an effect ended: `expired` (time up / last tick done), `died` (bearer died), `cleared`
 * (`clearEffects`, e.g. GM, tests; `cleanse`, R2.1), `replaced` (never emitted: a refresh keeps the key and emits
 * `effects.applied {refreshed: true}`), `capacity` (dropped as the oldest when
 * `balance.skills.max_effects_per_entity` was reached).
 */
export type EffectRemoveReason = 'expired' | 'died' | 'cleared' | 'capacity';

/** Profiler section of the effects system. */
export const EFFECTS_SECTION = 'effects.update';
