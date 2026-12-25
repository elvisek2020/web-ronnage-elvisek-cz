/**
 * Pure timing of the combat effects (M3 §7): attack lunge, hit flash, death fall and fade, and the
 * floating damage numbers. Time is passed in; nothing here touches three.js or the DOM.
 */
import type { CombatEventMessage } from '@ronnage/protocol';

/** Duration of the attack lunge (s) and how far the attacker leans forward (m). */
export const LUNGE_S = 0.25;
export const LUNGE_M = 0.3;
/** Duration of the hit flash (s): a warm glow that is brightest at once and goes out, never a white silhouette. */
export const FLASH_S = 0.22;
/** Death: falling on the side (s), then fading out (s). */
export const FALL_S = 0.4;
export const FADE_S = 1.5;
/** R2.1: words are read, not glanced at (s). */
export const FLOAT_WORD_S = 1.5;
/** Floating numbers rise this far (m) while fading over their lifetime (s). */
export const FLOAT_S = 1;
export const FLOAT_RISE_M = 1.2;

/** Forward offset of an attacker `elapsedS` after its swing (out and back), 0 when done. */
export function lungeOffset(elapsedS: number): number {
  if (!(elapsedS >= 0) || elapsedS >= LUNGE_S) return 0;
  return Math.sin((elapsedS / LUNGE_S) * Math.PI) * LUNGE_M;
}

/** Strength (1 → 0) of the hit flash of a swing `elapsedS` ago. */
export function flashLevel(elapsedS: number): number {
  if (!(elapsedS >= 0) || elapsedS >= FLASH_S) return 0;
  const left = 1 - elapsedS / FLASH_S;
  return left * left;
}

export interface DeathPose {
  /** Roll around the forward axis (radians, π/2 = lying on the side). */
  roll: number;
  /** Opacity 0..1 (fading starts after the fall). */
  opacity: number;
}

/**
 * Pose of a dying entity `elapsedS` after `dead` turned true. Players (`fade: false`) stay lying
 * until they respawn; mob corpses fade out (the server removes the entry after `corpse_s`).
 */
export function deathPose(elapsedS: number, fade = true): DeathPose {
  const t = Math.min(Math.max(elapsedS / FALL_S, 0), 1);
  // Ease-in: the body tips slowly, then drops.
  const roll = (Math.PI / 2) * t * t;
  if (!fade || elapsedS <= FALL_S) return { roll, opacity: 1 };
  const opacity = 1 - Math.min((elapsedS - FALL_S) / FADE_S, 1);
  return { roll, opacity };
}

/**
 * Floating text styles: M3 damage numbers, M4 XP/SP gains and level-up texts, M7 heals (green
 * `+N`) and damage-over-time ticks (smaller numbers).
 */
export type FloatingKind =
  | 'damage'
  | 'crit'
  | 'miss'
  | 'taken'
  | 'xp'
  | 'level'
  | 'heal'
  | 'dot'
  /** R2.1: what a shield took; a cast that was broken; one that nothing breaks. */
  | 'absorbed'
  | 'broken'
  | 'held';

export interface FloatingTextSpec {
  /** i18n key and params of the text (plain numbers use `null` key: the number itself). */
  i18nKey: string | null;
  params?: Record<string, number>;
  /** The text when no key is needed (plain damage). */
  plain?: string;
  kind: FloatingKind;
}

/**
 * What to float above `dst` for one swing: a miss shows the miss text, a crit the bigger crit
 * text, damage taken by the own character is red. The caller translates `i18nKey`.
 * M7: skill hits use the same styles (crit reused); a heal floats a green `+N`
 * (`ui.skills.float_heal`), a damage-over-time tick a smaller number (red when taken).
 */
export function floatingTextFor(
  event: CombatEventMessage,
  selfId: number | null,
): FloatingTextSpec {
  const amount = Math.round(event.dmg);
  if (event.heal === true) {
    return { i18nKey: 'ui.skills.float_heal', params: { amount }, kind: 'heal' };
  }
  if (event.miss) return { i18nKey: 'ui.combat.miss', kind: 'miss' };
  const taken = selfId !== null && event.dst === selfId;
  // M4.18: the ground takes health: with a minus, nobody swung.
  if (event.hazard !== undefined) {
    return { i18nKey: null, plain: `−${amount}`, kind: taken ? 'taken' : 'dot' };
  }
  if (event.periodic === true) {
    return { i18nKey: null, plain: String(amount), kind: taken ? 'taken' : 'dot' };
  }
  if (event.crit) {
    return { i18nKey: 'ui.combat.crit', params: { amount }, kind: taken ? 'taken' : 'crit' };
  }
  return { i18nKey: null, plain: String(amount), kind: taken ? 'taken' : 'damage' };
}

/**
 * R2.1: everything that floats for one event: the loss of health, and beside it what the shield took. A blow that reached no
 * health is no miss and no zero.
 */
export function floatingTextsFor(
  event: CombatEventMessage,
  selfId: number | null,
): FloatingTextSpec[] {
  const absorbed = event.heal === true || event.miss ? 0 : Math.round(event.absorbed ?? 0);
  if (absorbed <= 0) return [floatingTextFor(event, selfId)];
  const taken: FloatingTextSpec = { i18nKey: null, plain: String(absorbed), kind: 'absorbed' };
  return event.dmg > 0 ? [floatingTextFor(event, selfId), taken] : [taken];
}

export interface FloatState {
  /** Height above the anchor (m). */
  rise: number;
  opacity: number;
  /** False once the number has expired (remove it). */
  alive: boolean;
}

/**
 * Rise and opacity of a floating number `ageS` after it appeared. Numbers spawned in the same
 * frame for the same entity are stacked by `slot` (0, 1, 2, ...) so they do not overlap. `lifeS`: words stay longer.
 */
export function floatState(ageS: number, slot = 0, lifeS = FLOAT_S): FloatState {
  if (!(ageS >= 0) || ageS >= lifeS) return { rise: 0, opacity: 0, alive: false };
  const t = ageS / lifeS;
  return {
    rise: FLOAT_RISE_M * (1 - (1 - t) * (1 - t)) + slot * 0.35,
    // Fully visible for the first half, then fade.
    opacity: t < 0.5 ? 1 : 1 - (t - 0.5) / 0.5,
    alive: true,
  };
}
