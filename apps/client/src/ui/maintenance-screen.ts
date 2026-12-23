/**
 * P1.2 "Probíhá údržba" screen (docs/milestones/P1.2.md §9.1, docs/modules/client-maintenance.md):
 * covers the world view while the connection is in maintenance mode (status `maintenance`): what
 * is going on, the countdown to the next automatic attempt, "Zkusit hned" (`retryNow`) and
 * "Zpět na výběr postav" (the app's normal leave: `connection.stop()` tracked by the LeaveGate,
 * then the character list). Thin DOM: the texts come from `maintenance-model.ts`.
 */
import type { Translate } from '../i18n/translator';
import { button, el } from './dom';
import { MAINTENANCE_UI_KEYS, retryAtOf, retryText } from './maintenance-model';

export interface MaintenanceScreen {
  readonly element: HTMLElement;
  readonly visible: boolean;
  /** Shows the screen (or updates it) for a `maintenance` status received now. */
  show(retryInMs: number | null): void;
  hide(): void;
  /** M4.15: the world behind it is complete again: fades out. */
  fadeOut(): void;
  destroy(): void;
}

export interface MaintenanceScreenOptions {
  t: Translate;
  retryNow: () => void;
  back: () => void;
  now?: () => number;
}

const TICK_MS = 250;
/** Fade when the world is back (ms, styles/maintenance.css). */
const FADE_MS = 250;

export function createMaintenanceScreen(options: MaintenanceScreenOptions): MaintenanceScreen {
  const { t } = options;
  const now = options.now ?? Date.now;
  const retryLine = el('p', {
    className: 'maintenance-screen__retry',
    attrs: { 'aria-live': 'polite' },
  });
  const retryButton = button(
    t(MAINTENANCE_UI_KEYS.screenRetryNow),
    () => options.retryNow(),
    'button button--primary',
  );
  const backButton = button(t(MAINTENANCE_UI_KEYS.screenBack), () => options.back(), 'button');
  const panel = el(
    'div',
    {
      className: 'maintenance-screen__panel',
      attrs: { role: 'alertdialog', 'aria-labelledby': 'maintenance-screen-title' },
    },
    el('h2', {
      className: 'maintenance-screen__title',
      text: t(MAINTENANCE_UI_KEYS.screenTitle),
      attrs: { id: 'maintenance-screen-title' },
    }),
    el('p', { className: 'maintenance-screen__text', text: t(MAINTENANCE_UI_KEYS.screenText) }),
    retryLine,
    el('div', { className: 'maintenance-screen__actions' }, retryButton, backButton),
  );
  const element = el('div', { className: 'maintenance-screen' }, panel);
  element.hidden = true;

  let retryAt: number | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  const stopTimer = () => {
    if (timer) clearInterval(timer);
    timer = null;
  };
  let fadeTimer: ReturnType<typeof setTimeout> | null = null;
  const stopFade = () => {
    if (fadeTimer) clearTimeout(fadeTimer);
    fadeTimer = null;
    element.classList.remove('maintenance-screen--leaving');
  };
  const hide = () => {
    stopTimer();
    stopFade();
    element.hidden = true;
  };
  const render = () => {
    const line = retryText(retryAt, now());
    const value = t(line.key, line.params);
    if (retryLine.textContent !== value) retryLine.textContent = value;
    // While an attempt runs, "Zkusit hned" has nothing to cut short.
    retryButton.disabled = retryAt === null;
  };

  return {
    element,
    get visible() {
      return !element.hidden;
    },
    show(retryInMs) {
      const wasHidden = element.hidden;
      stopFade();
      retryAt = retryAtOf(retryInMs, now());
      element.hidden = false;
      render();
      if (!timer) timer = setInterval(render, TICK_MS);
      if (wasHidden) backButton.focus({ preventScroll: true });
    },
    hide,
    fadeOut() {
      if (element.hidden || fadeTimer) return;
      stopTimer();
      element.classList.add('maintenance-screen--leaving');
      fadeTimer = setTimeout(hide, FADE_MS);
    },
    destroy() {
      stopTimer();
      stopFade();
    },
  };
}
