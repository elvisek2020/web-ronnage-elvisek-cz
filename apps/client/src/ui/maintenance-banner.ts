/**
 * P1.2 countdown banner (docs/milestones/P1.2.md §9.1, docs/modules/client-maintenance.md): top
 * centre of the world screen, right below the compass. While it is visible the world screen gets
 * `data-maintenance-banner`, which moves the target frame and the notices below it
 * (styles/maintenance.css), so it never covers the compass, the minimap, the target frame or the
 * chat. Thin DOM: every decision is in `maintenance-model.ts`.
 */
import './styles/maintenance.css';
import type { ServerNoticeMessage } from '@ronnage/protocol';
import type { Translate } from '../i18n/translator';
import { el } from './dom';
import {
  HIDDEN_BANNER,
  bannerAfterNotice,
  bannerTicks,
  bannerView,
  type BannerState,
} from './maintenance-model';

export interface MaintenanceBanner {
  readonly element: HTMLElement;
  /** A `server_notice` arrived now. */
  notice(notice: ServerNoticeMessage): void;
  /** Hides the banner (the maintenance screen took over, or the world is left). */
  hide(): void;
  destroy(): void;
}

export interface MaintenanceBannerOptions {
  t: Translate;
  /** Gets `data-maintenance-banner` while the banner is visible (the world screen). */
  host?: HTMLElement | null;
  now?: () => number;
}

const TICK_MS = 1_000;

export function createMaintenanceBanner(options: MaintenanceBannerOptions): MaintenanceBanner {
  const { t } = options;
  const now = options.now ?? Date.now;
  const title = el('strong', { className: 'maintenance-banner__title' });
  const hint = el('span', { className: 'maintenance-banner__hint' });
  const reason = el('span', { className: 'maintenance-banner__reason' });
  const element = el(
    'div',
    {
      className: 'maintenance-banner',
      // Polite: the minute text changes rarely; the per-second changes are not re-announced
      // (aria-atomic off, only the title changes).
      attrs: { role: 'status', 'aria-live': 'polite' },
    },
    title,
    el('span', { className: 'maintenance-banner__details' }, hint, reason),
  );
  element.hidden = true;

  let state: BannerState = HIDDEN_BANNER;
  let timer: ReturnType<typeof setInterval> | null = null;

  const stopTimer = () => {
    if (timer) clearInterval(timer);
    timer = null;
  };

  const render = () => {
    const view = bannerView(state, now());
    element.hidden = view === null;
    if (view === null) {
      options.host?.removeAttribute('data-maintenance-banner');
      stopTimer();
      return;
    }
    options.host?.setAttribute('data-maintenance-banner', '');
    element.classList.toggle('maintenance-banner--urgent', view.urgent);
    element.classList.toggle('maintenance-banner--closing', view.closing);
    const titleText = t(view.text.key, view.text.params);
    if (title.textContent !== titleText) title.textContent = titleText;
    hint.textContent = view.hintKey ? t(view.hintKey) : '';
    hint.hidden = view.hintKey === null;
    reason.textContent = view.reasonKey ? t(view.reasonKey) : '';
    reason.hidden = view.reasonKey === null;
    // A countdown that reached "saving" stops ticking.
    if (view.closing) stopTimer();
  };

  const update = (next: BannerState) => {
    state = next;
    stopTimer();
    if (bannerTicks(state)) timer = setInterval(render, TICK_MS);
    render();
  };

  return {
    element,
    notice(notice) {
      update(bannerAfterNotice(state, notice, now()));
    },
    hide() {
      update(HIDDEN_BANNER);
    },
    destroy() {
      stopTimer();
      options.host?.removeAttribute('data-maintenance-banner');
    },
  };
}
