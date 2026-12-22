/**
 * M5.1 event banner (docs/milestones/M5.1.md §8, docs/modules/client-events.md): top centre of the
 * world screen, right below the compass and, when the P1.2 maintenance banner is visible, stacked
 * below it (styles/events.css). Shows the invasion's name, the countdown to the first wave, then
 * wave X/Y, mobs left and time left, the own contribution bar and the result. While it is visible
 * the world screen gets `data-event-banner`, which moves the target frame and the notices below it.
 * Thin DOM (`textContent` only): every decision is in `event-banner-model.ts`.
 */
import './styles/events.css';
import type { EventProgressMessage } from '@ronnage/protocol';
import type { EventEntry } from '../events/event-store';
import type { Translate } from '../i18n/translator';
import { el } from './dom';
import { eventBannerView, type EventBannerState } from './event-banner-model';

export interface EventBanner {
  readonly element: HTMLElement;
  /** The invasion or the own progress changed. */
  update(invasion: EventEntry | null, progress: EventProgressMessage | null): void;
  destroy(): void;
}

export interface EventBannerOptions {
  t: Translate;
  /** Gets `data-event-banner` while the banner is visible (the world screen). */
  host?: HTMLElement | null;
  now?: () => number;
}

const TICK_MS = 1_000;
const STATES: readonly EventBannerState[] = ['announced', 'running', 'success', 'failure'];

export function createEventBanner(options: EventBannerOptions): EventBanner {
  const { t } = options;
  const now = options.now ?? Date.now;
  const label = el('span', { className: 'event-banner__label' });
  const title = el('strong', { className: 'event-banner__title' });
  const status = el('span', { className: 'event-banner__status' });
  const fill = el('span', { className: 'event-banner__fill' });
  const bar = el(
    'span',
    {
      className: 'event-banner__bar',
      attrs: { role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100' },
    },
    fill,
  );
  const share = el('span', { className: 'event-banner__share' });
  const note = el('span', { className: 'event-banner__note' });
  const contribution = el('span', { className: 'event-banner__contribution' }, bar, share, note);
  const element = el(
    'div',
    {
      className: 'event-banner',
      // Polite: phase and wave changes are announced; the per-second clock is not re-read
      // (aria-atomic off).
      attrs: { role: 'status', 'aria-live': 'polite' },
    },
    el('span', { className: 'event-banner__head' }, label, title),
    status,
    contribution,
  );
  element.hidden = true;

  let invasion: EventEntry | null = null;
  let progress: EventProgressMessage | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;

  const stopTimer = () => {
    if (timer) clearInterval(timer);
    timer = null;
  };
  const setText = (node: HTMLElement, value: string) => {
    if (node.textContent !== value) node.textContent = value;
  };

  /** Renders; returns whether the banner still needs its 1 s timer. */
  const render = (): boolean => {
    const view = eventBannerView(invasion, progress, now());
    element.hidden = view === null;
    if (view === null) {
      options.host?.removeAttribute('data-event-banner');
      return false;
    }
    options.host?.setAttribute('data-event-banner', '');
    for (const state of STATES)
      element.classList.toggle(`event-banner--${state}`, state === view.state);
    element.classList.toggle('event-banner--urgent', view.urgent);
    setText(label, t(view.label.key));
    setText(title, t(view.title.key));
    setText(status, view.parts.map((part) => t(part.key, part.params)).join(' · '));
    // The row keeps its height when empty, so the banner never jumps (constant --event-banner-h).
    contribution.classList.toggle('event-banner__contribution--empty', view.contribution === null);
    if (view.contribution) {
      fill.style.width = `${view.contribution.pct}%`;
      bar.setAttribute('aria-valuenow', String(Math.round(view.contribution.pct)));
      setText(share, t(view.contribution.text.key, view.contribution.text.params));
      setText(note, t(view.contribution.note.key));
      contribution.classList.toggle(
        'event-banner__contribution--eligible',
        view.contribution.eligible,
      );
    } else {
      fill.style.width = '0%';
      setText(share, '');
      setText(note, '');
    }
    return view.ticks;
  };

  const refresh = () => {
    const ticks = render();
    if (ticks && !timer)
      timer = setInterval(() => {
        if (!render()) stopTimer();
      }, TICK_MS);
    else if (!ticks) stopTimer();
  };

  return {
    element,
    update(nextInvasion, nextProgress) {
      invasion = nextInvasion;
      progress = nextProgress;
      refresh();
    },
    destroy() {
      stopTimer();
      options.host?.removeAttribute('data-event-banner');
    },
  };
}
