/**
 * HP / MP gauges of the world HUD. M4.9 drew them as tall rune crystals beside the action bar;
 * M4.11 (docs/milestones/M4.11.md §3, ADR 0043; the player asked for horizontal indicators) lays
 * them out as two horizontal bars in one row above the bar, mirrored around the level medallion:
 * health on the left draining to the right, mana on the right draining to the left, so both empty
 * towards the centre. Our own look (styles/gauges.css), not orbs: a bronze frame with pointed
 * ends, dark smoky glass, a liquid layer clipped to the level (`--gauge-level` 0..1, set from
 * script: no inline styles, CSP), a lagging pale "damage trail" layer, a highlight line, a round
 * rune cap at the outer end (inline SVG from `icons.ts`) and the value "180 / 240" centred. Health
 * under `LOW_HP_PCT` (30 %) pulses slowly, fill and rune cap (static glow with reduced motion);
 * round 1 of the M4.11 polish gave the liquids the RonnAge palette (matte madder red, runic
 * teal-blue ink) instead of glossy red and blue. Accessible as `role="meter"`
 * (`ui.orbs.*` keys keep their M4.8.1 names). The view models are pure and tested in node.
 */
import type { Translate } from '../i18n/translator';
import { el } from './dom';
import { icon } from './icons';

/** Health under this share of the maximum (in percent) counts as low: the HP gauge pulses. */
export const LOW_HP_PCT = 30;

export type GaugeKind = 'hp' | 'mp';

export interface GaugeModel {
  kind: GaugeKind;
  /** Liquid level 0..1 (0 for a non-positive maximum). */
  level: number;
  /** Shown and announced value, clamped to 0..max (whole numbers). */
  value: number;
  max: number;
  /** Health is low (alive, under `LOW_HP_PCT`); always false for mana. */
  low: boolean;
}

const GAUGE_KEYS: Record<GaugeKind, { label: string; valueText: string }> = {
  hp: { label: 'ui.combat.hp', valueText: 'ui.orbs.hp_valuetext' },
  mp: { label: 'ui.combat.mp', valueText: 'ui.orbs.mp_valuetext' },
};

function wholeOrZero(value: number): number {
  return Number.isFinite(value) ? Math.round(value) : 0;
}

/** The gauge for a value and maximum (garbage in = an empty gauge, never NaN). */
export function gaugeModel(kind: GaugeKind, value: number, max: number): GaugeModel {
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
 * What the screen-reader note of the HP gauge does on an update: `announce` when health just
 * became low, `clear` when it is no longer low, `keep` otherwise (no repeated announcements).
 */
export function lowHpNotice(wasLow: boolean, isLow: boolean): 'announce' | 'clear' | 'keep' {
  if (isLow === wasLow) return 'keep';
  return isLow ? 'announce' : 'clear';
}

/**
 * Digits of the larger number of a model (3 for "180 / 240"): the CSS picks a smaller font for
 * long values (`data-digits`), so "12345 / 12345" still fits a narrow bar.
 */
export function gaugeDigits(model: Pick<GaugeModel, 'value' | 'max'>): number {
  return String(Math.max(model.value, model.max, 0)).length;
}

export interface VitalGauge {
  /** The meter itself. */
  readonly element: HTMLElement;
  /** HP only: visually hidden polite note ("Zdraví dochází!"), placed by the caller. */
  readonly note: HTMLElement | null;
  /** The last model shown (null before the first `set`). */
  readonly model: GaugeModel | null;
  set(value: number, max: number): void;
}

/** Builds one gauge; it stays empty (and has no value) until the first `set`. */
export function createVitalGauge(kind: GaugeKind, t: Translate): VitalGauge {
  const keys = GAUGE_KEYS[kind];
  const label = t(keys.label);
  const trail = el('span', { className: 'gauge__trail' });
  const fill = el('span', { className: 'gauge__fill' });
  const shine = el('span', { className: 'gauge__shine' });
  const core = el('span', { className: 'gauge__core' }, trail, fill, shine);
  const frame = el('span', { className: 'gauge__frame' }, core);
  const cap = el('span', { className: 'gauge__cap' });
  cap.append(icon(kind === 'hp' ? 'rune_life' : 'rune_mind', 'icon gauge__rune'));
  const text = el('span', { className: 'gauge__text', attrs: { 'aria-hidden': 'true' } });
  const element = el('div', {
    className: `gauge gauge--${kind} gauge--empty`,
    attrs: {
      role: 'meter',
      'aria-label': label,
      'aria-valuemin': '0',
      'aria-valuemax': '1',
      'aria-valuenow': '0',
      'data-testid': `gauge-${kind}`,
    },
  });
  element.append(frame, cap, text);
  element.style.setProperty('--gauge-level', '0');
  // Health only: a polite note when it drops low (outside the meter, whose children are
  // presentational).
  const note =
    kind === 'hp'
      ? el('span', { className: 'gauge__sr', attrs: { role: 'status', 'aria-live': 'polite' } })
      : null;

  let shown: GaugeModel | null = null;
  return {
    element,
    note,
    get model() {
      return shown;
    },
    set(value, max) {
      const next = gaugeModel(kind, value, max);
      const wasLow = shown?.low ?? false;
      shown = next;
      element.style.setProperty('--gauge-level', next.level.toFixed(4));
      element.setAttribute('aria-valuemax', String(Math.max(next.max, 1)));
      element.setAttribute('aria-valuenow', String(next.value));
      const params = { value: next.value, max: next.max };
      element.setAttribute('aria-valuetext', t(keys.valueText, params));
      const valueText = t('ui.combat.bar_value', params);
      element.title = `${label}: ${valueText}`;
      text.textContent = valueText;
      element.dataset.digits = String(Math.min(gaugeDigits(next), 6));
      element.classList.toggle('gauge--low', next.low);
      element.classList.toggle('gauge--empty', next.value === 0);
      if (note) {
        const action = lowHpNotice(wasLow, next.low);
        if (action === 'announce') note.textContent = t('ui.orbs.hp_low');
        else if (action === 'clear') note.textContent = '';
      }
    },
  };
}
