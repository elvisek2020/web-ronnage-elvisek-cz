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
import './styles/encounters.css';

export interface EncounterBanner {
  readonly element: HTMLElement;
  readonly shown: boolean;
  /** Null = hidden. Cheap while nothing changes. */
  show(view: EncounterBannerView | null): void;
}

const TONES: readonly EncounterBannerTone[] = ['plain', 'rises', 'break', 'time'];

export function createEncounterBanner(t: Translate): EncounterBanner {
  const label = el('span', { className: 'encounter-banner__label' });
  const title = el('strong', { className: 'encounter-banner__title' });
  const points = el('span', { className: 'encounter-banner__points', attrs: { role: 'img' } });
  const status = el('span', { className: 'encounter-banner__status' });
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
    el('span', { className: 'encounter-banner__head' }, points, title),
    status,
  );
  element.hidden = true;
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
      // The seconds of the last minute are not read.
      if (tone === 'time') status.setAttribute('aria-live', 'off');
      else status.removeAttribute('aria-live');
      status.textContent = view.status ? t(view.status.key, view.status.params) : '';
    },
  };
}
