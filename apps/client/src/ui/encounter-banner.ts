/**
 * R2.4 (docs/modules/client-encounters.md): the banner of the own private fight, in the place of the events, which step back meanwhile
 * (`ui/event-hud.ts`): the fight is over in a few minutes, a raid tells its number again. Thin DOM, everything is decided in
 * `encounter-banner-model.ts`.
 */
import type { Translate } from '../i18n/translator';
import { el } from './dom';
import {
  ENCOUNTER_KEYS,
  type EncounterBannerTone,
  type EncounterBannerView,
} from './encounter-banner-model';
import { TRIAL_KEYS } from './trials/banner';
import './styles/encounters.css';

export interface EncounterBanner {
  readonly element: HTMLElement;
  readonly shown: boolean;
  /** Null = hidden. Cheap while nothing changes. */
  show(view: EncounterBannerView | null): void;
}

const TONES: readonly EncounterBannerTone[] = [
  'plain',
  'rises',
  'break',
  'time',
  'open',
  'hush',
  'slipped',
];

export function createEncounterBanner(t: Translate): EncounterBanner {
  const label = el('span', { className: 'encounter-banner__label' });
  const title = el('strong', { className: 'encounter-banner__title' });
  const points = el('span', { className: 'encounter-banner__points', attrs: { role: 'img' } });
  const status = el('span', { className: 'encounter-banner__status' });
  // HN, PV1: a small bottle for each draught that still goes down, and the time the skin is open as the lower edge.
  const draughts = el('span', {
    className: 'encounter-banner__draughts',
    attrs: { role: 'img' },
  });
  draughts.hidden = true;
  const open = el('i', { className: 'encounter-banner__open', attrs: { 'aria-hidden': 'true' } });
  open.hidden = true;
  // In the place of the panel of the target: its name in its health.
  const bodyFill = el('i', { className: 'encounter-banner__health' });
  const bodyName = el('span');
  // Not read at every blow.
  const body = el(
    'span',
    { className: 'encounter-banner__body', attrs: { 'aria-live': 'off' } },
    bodyFill,
    bodyName,
  );
  body.hidden = true;
  const element = el(
    'div',
    {
      className: 'encounter-banner',
      // Polite: phases and the call to break are read, each alone (a `status` is atomic by itself).
      attrs: {
        role: 'status',
        'aria-live': 'polite',
        'aria-atomic': 'false',
        'data-testid': 'encounter-banner',
        'data-hud-solid': '',
      },
    },
    label,
    body,
    el('span', { className: 'encounter-banner__head' }, points, title),
    draughts,
    open,
    status,
  );
  element.hidden = true;
  type Trial = NonNullable<EncounterBannerView['trial']>;
  const showDraughts = (count: Trial['draughts']) => {
    draughts.hidden = count === null;
    if (!count) return;
    draughts.setAttribute('aria-label', t(TRIAL_KEYS.draughts, { count: count.left }));
    // Shape says it: a full bottle, or only its outline.
    draughts.replaceChildren(
      ...Array.from({ length: count.of }, (_, i) =>
        el('i', { className: i < count.left ? 'is-full' : 'is-empty' }),
      ),
    );
  };
  const showBody = (now: Trial['body']) => {
    body.hidden = now === null;
    label.hidden = now !== null;
    if (!now) return;
    bodyFill.style.width = `${Math.min(Math.max(now.hpPct, 0), 100)}%`;
    const value = t('ui.combat.bar_value', { value: Math.round(now.hpPct), max: 100 });
    bodyName.textContent = `${t(now.nameKey)} · ${value}`;
  };
  let openUntilMs = 0;
  const showOpen = (now: Trial['open']) => {
    open.hidden = now === null;
    element.classList.toggle('is-open', now !== null);
    if (!now) {
      openUntilMs = 0;
      return;
    }
    // Told again a few ms apart it goes on, and does not begin anew.
    if (Math.abs(now.untilMs - openUntilMs) < 250) return;
    openUntilMs = now.untilMs;
    const leftMs = Math.max(now.untilMs - performance.now(), 0);
    open.style.setProperty('--open-of', `${Math.round(now.ofMs)}ms`);
    open.style.setProperty('--open-past', `${Math.round(Math.min(leftMs - now.ofMs, 0))}ms`);
    // The same animation begins again only on another name.
    open.classList.toggle('is-again');
  };
  let last = '';
  return {
    element,
    get shown() {
      return !element.hidden;
    },
    show(view) {
      const key = JSON.stringify(view);
      if (key === last) return;
      last = key;
      element.hidden = view === null;
      if (!view) return;
      const { phase, phases, tone } = view;
      for (const one of TONES) element.classList.toggle(`encounter-banner--${one}`, one === tone);
      label.textContent = t(view.label.key);
      title.textContent = t(view.title.key);
      points.setAttribute('aria-label', t(ENCOUNTER_KEYS.phaseOf, { phase, phases }));
      // Shape says it: behind = full, now = a flame, to come = a ring.
      points.replaceChildren(
        ...Array.from({ length: phases }, (_, i) =>
          el('i', {
            className: i + 1 < phase ? 'is-over' : i + 1 === phase ? 'is-now' : 'is-ahead',
          }),
        ),
      );
      showDraughts(view.trial?.draughts ?? null);
      showOpen(view.trial?.open ?? null);
      showBody(view.trial?.body ?? null);
      // The seconds of the last minute are not read.
      if (tone === 'time') status.setAttribute('aria-live', 'off');
      else status.removeAttribute('aria-live');
      status.textContent = view.status ? t(view.status.key, view.status.params) : '';
    },
  };
}
