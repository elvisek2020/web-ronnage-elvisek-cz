/**
 * HP / MP orbs of the world HUD (M4.8.1, replaces the M3 bars): a red glass orb on the left of
 * the action bar and a blue one on the right. The liquid level follows the fill, the value
 * `cur / max` sits inside and health under `LOW_HP_PCT` pulses (static glow with reduced motion,
 * styles/orbs.css). Accessible as `role="meter"`. The view models are pure and tested in node.
 */
import type { Translate } from '../i18n/translator';
import { el } from './dom';

/** Health under this share of the maximum (in percent) counts as low: the HP orb pulses. */
export const LOW_HP_PCT = 25;

export type OrbKind = 'hp' | 'mp';

export interface OrbModel {
  kind: OrbKind;
  /** Liquid level 0..1 (0 for a non-positive maximum). */
  level: number;
  /** Shown and announced value, clamped to 0..max (whole numbers). */
  value: number;
  max: number;
  /** Health is low (alive, under `LOW_HP_PCT`); always false for mana. */
  low: boolean;
}

const ORB_KEYS: Record<OrbKind, { label: string; valueText: string }> = {
  hp: { label: 'ui.combat.hp', valueText: 'ui.orbs.hp_valuetext' },
  mp: { label: 'ui.combat.mp', valueText: 'ui.orbs.mp_valuetext' },
};

function wholeOrZero(value: number): number {
  return Number.isFinite(value) ? Math.round(value) : 0;
}

/** The orb for a value and maximum (garbage in = an empty orb, never NaN). */
export function orbModel(kind: OrbKind, value: number, max: number): OrbModel {
  const safeMax = Math.max(wholeOrZero(max), 0);
  const safeValue = Math.min(Math.max(wholeOrZero(value), 0), safeMax);
  const level = safeMax > 0 ? safeValue / safeMax : 0;
  return {
    kind,
    level,
    value: safeValue,
    max: safeMax,
    low: kind === 'hp' && safeValue > 0 && level * 100 < LOW_HP_PCT,
  };
}

/**
 * What the screen-reader note of the HP orb does on an update: `announce` when health just became
 * low, `clear` when it is no longer low, `keep` otherwise (no repeated announcements).
 */
export function lowHpNotice(wasLow: boolean, isLow: boolean): 'announce' | 'clear' | 'keep' {
  if (isLow === wasLow) return 'keep';
  return isLow ? 'announce' : 'clear';
}

export interface Orb {
  /** The meter itself. */
  readonly element: HTMLElement;
  /** HP only: visually hidden polite note ("Zdraví dochází!"), placed by the caller. */
  readonly note: HTMLElement | null;
  /** The last model shown (null before the first `set`). */
  readonly model: OrbModel | null;
  set(value: number, max: number): void;
}

/** Builds one orb; it stays empty (and has no value) until the first `set`. */
export function createOrb(kind: OrbKind, t: Translate): Orb {
  const keys = ORB_KEYS[kind];
  const label = t(keys.label);
  const liquid = el('span', { className: 'orb__liquid' });
  const surface = el('span', { className: 'orb__surface' });
  const valueText = el('span', { className: 'orb__value' });
  const text = el(
    'span',
    { className: 'orb__text', attrs: { 'aria-hidden': 'true' } },
    el('span', { className: 'orb__label', text: label }),
    valueText,
  );
  const glass = el('span', { className: 'orb__glass' }, liquid, surface, text);
  const element = el('div', {
    className: `orb orb--${kind}`,
    attrs: {
      role: 'meter',
      'aria-label': label,
      'aria-valuemin': '0',
      'aria-valuemax': '1',
      'aria-valuenow': '0',
      'data-testid': `orb-${kind}`,
    },
  });
  element.append(glass);
  element.style.setProperty('--orb-level', '0');
  // Health only: a polite note when it drops low (outside the meter, whose children are
  // presentational).
  const note =
    kind === 'hp'
      ? el('span', { className: 'orb__sr', attrs: { role: 'status', 'aria-live': 'polite' } })
      : null;

  let current: OrbModel | null = null;
  return {
    element,
    note,
    get model() {
      return current;
    },
    set(value, max) {
      const next = orbModel(kind, value, max);
      const wasLow = current?.low ?? false;
      current = next;
      element.style.setProperty('--orb-level', String(next.level));
      element.setAttribute('aria-valuemax', String(Math.max(next.max, 1)));
      element.setAttribute('aria-valuenow', String(next.value));
      const params = { value: next.value, max: next.max };
      element.setAttribute('aria-valuetext', t(keys.valueText, params));
      element.title = `${label}: ${t('ui.combat.bar_value', params)}`;
      valueText.textContent = t('ui.combat.bar_value', params);
      element.classList.toggle('orb--low', next.low);
      element.classList.toggle('orb--empty', next.value === 0);
      if (note) {
        const action = lowHpNotice(wasLow, next.low);
        if (action === 'announce') note.textContent = t('ui.orbs.hp_low');
        else if (action === 'clear') note.textContent = '';
      }
    },
  };
}
