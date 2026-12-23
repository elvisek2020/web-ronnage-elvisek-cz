/**
 * Area banner DOM (docs/milestones/M4.5.md §7.5): name of the entered area in the title font and
 * the recommended levels (or "safe place") below, for `AREA_BANNER_MS`, then a fade of
 * `AREA_BANNER_FADE_MS` (CSS transition; none under prefers-reduced-motion). A polite live region
 * that stays in the DOM, so screen readers announce each entry.
 */
import { el } from '../dom';
import { AREA_BANNER_FADE_MS, AREA_BANNER_MS } from './area-tracker';

export interface AreaBannerView {
  readonly element: HTMLElement;
  show(title: string, subtitle: string | null): void;
  /** M6.3: another second line under the banner on the screen (an arrival told after it). */
  setSubtitle(text: string): void;
  /** A banner is on the screen (not fading). */
  readonly visible: boolean;
  /** Hides at once (world paused or left). */
  hide(): void;
  destroy(): void;
}

export function createAreaBannerView(): AreaBannerView {
  const title = el('p', { className: 'nav-banner__title' });
  const subtitle = el('p', { className: 'nav-banner__subtitle' });
  const element = el(
    'div',
    { className: 'nav-banner', attrs: { role: 'status', 'aria-live': 'polite' } },
    title,
    subtitle,
  );
  let hideTimer: ReturnType<typeof setTimeout> | null = null;
  let clearTimer: ReturnType<typeof setTimeout> | null = null;

  const clearTimers = () => {
    if (hideTimer) clearTimeout(hideTimer);
    if (clearTimer) clearTimeout(clearTimer);
    hideTimer = null;
    clearTimer = null;
  };

  const hide = () => {
    clearTimers();
    element.classList.remove('nav-banner--visible');
    title.textContent = '';
    subtitle.textContent = '';
  };

  return {
    element,
    get visible() {
      return element.classList.contains('nav-banner--visible');
    },
    setSubtitle(text) {
      subtitle.textContent = text;
      subtitle.hidden = false;
    },
    show(text, sub) {
      clearTimers();
      element.classList.add('nav-banner--visible');
      title.textContent = text;
      subtitle.textContent = sub ?? '';
      subtitle.hidden = sub === null;
      hideTimer = setTimeout(() => {
        hideTimer = null;
        element.classList.remove('nav-banner--visible');
        // Text goes after the fade (the live region keeps it until then).
        clearTimer = setTimeout(() => {
          clearTimer = null;
          title.textContent = '';
          subtitle.textContent = '';
        }, AREA_BANNER_FADE_MS);
      }, AREA_BANNER_MS);
    },
    hide,
    destroy: hide,
  };
}
