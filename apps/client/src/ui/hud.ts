import type { Translate } from '../i18n';
import { el, type Screen } from './dom';

export interface Hud {
  /** Replaces the current screen (auth, characters, world HUD, loading). */
  show(screen: Screen): void;
  /** Shows a persistent error banner (i18n key) that outlives screen changes, e.g. no WebGL. */
  showError(i18nKey: string): void;
  /** Version of the server the client talks to (shown as a tooltip next to the client version). */
  setServerVersion(version: string): void;
}

/**
 * HTML overlay above the canvas: a slot for the current screen, a persistent error banner and the
 * build version. The overlay ignores pointer events except on interactive panels.
 */
export function createHud(root: HTMLElement, t: Translate, version: string): Hud {
  root.classList.add('hud');

  const slot = el('div', { className: 'hud__screen' });
  const banner = el('div', { className: 'hud__panel hud__banner', attrs: { role: 'alert' } });
  banner.hidden = true;
  const versionLabel = el('footer', {
    className: 'hud__version',
    text: t('ui.version', { version }),
  });
  root.append(slot, banner, versionLabel);

  let current: Screen | null = null;

  return {
    show(screen) {
      current?.destroy?.();
      current = screen;
      slot.replaceChildren(screen.element);
      // Move focus into the new screen for keyboard and screen-reader users.
      screen.element.querySelector<HTMLElement>('[data-autofocus], input')?.focus();
    },
    showError(key) {
      banner.hidden = false;
      banner.textContent = t(key);
    },
    setServerVersion(serverVersion) {
      versionLabel.title = serverVersion;
      versionLabel.dataset.serverVersion = serverVersion;
    },
  };
}
